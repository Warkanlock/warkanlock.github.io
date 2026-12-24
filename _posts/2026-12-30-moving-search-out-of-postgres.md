---
layout: post
title: "Moving search out of Postgres without downtime"
description: "How a SQL view of several hundred lines was replaced by an OpenSearch index fed from an outbox table, with the product running the whole time."
date: 2026-12-30
author: "Ignacio Brasca"
categories: systems
image: "https://blog.ignaciobrasca.com/img/gallery/i00052.jpg"
tags:
    - postgres
    - opensearch
    - architecture
---
{% include mermaid.html %}

## Introduction

A search box looks like a simple feature. You type something, you get a list, you click. How bad could it be, right?

Well, mine was a SQL view.

A view of several hundred lines, with one `UNION ALL` arm after another, where each arm assembled by hand a column of searchable text and a fake ID hashed from the row. If someone wanted a new type of record to show up in search, someone had to edit the SQL. I know this because that someone was me.

And it worked, until the product kept growing and the view didn't. A search took around 3 seconds. It could not rank, so the thing you were looking for could be there, but as result #47 (nobody trusts a search box that does that). And every keystroke was one more query against the same Postgres that was busy taking the writes.

So, I moved search to [OpenSearch](https://opensearch.org), and then I spent most of a year making that decision boring.

In this post I want to go through both halves: how we moved without taking the product down, and what you need to build around an index so you can sleep at night.

> Note: I changed the names of the records, here everything is customers and orders. The shape of the system is the real one, and the numbers are rounded or blurred on purpose.

## The index is a cache

If you take only one thing from here, take this one: **the index is a cache, and the database is the truth**.

It sounds obvious, but once you say it out loud a lot of decisions are already made for you:

1. A cache can be stale, as long as you know how stale.
2. A cache can be deleted and rebuilt, and nobody should panic about it.
3. Nothing that has to be correct can depend on a cache.

With those three in mind, the architecture looks like this:

<div class="mermaid">
flowchart TD
    W[A user saves an order] --> T
    subgraph T[Same Postgres transaction]
        D[(Records)]
        O[(Outbox)]
    end
    O -->|about once a minute, in bulk| K[Worker]
    K --> S[(OpenSearch)]
    Q[A user searches] --> S
    S -->|only IDs, already ranked| R[Load the records]
    D -->|the truth| R
    R --> A[Results]
    D -.-> C[Scheduled repairs]
    C -.->|index what is missing| S
</div>

The solid lines are the normal path, and the dotted ones are the repairs (I will come back to those).

Now, look at what is missing: there is no arrow from the save to OpenSearch. If the cluster is completely down, people can still save their orders, and the pending work waits in a table until the cluster comes back. The worst day this system can have is "search is a bit old".

## A table in the middle

That table is called an outbox, and I didn't invent anything here, the [transactional outbox](https://microservices.io/patterns/data/transactional-outbox) is an old pattern. When a record changes, you write a row that says "this needs to be indexed" in the same transaction as the change. Either both are saved or neither is.

What I like the most about it is how little code you need to avoid repeating work. There is one row per record, and when a second write arrives it merges into the row that is already there. Simplified, it's something like this:

```sql
INSERT INTO outbox (record_type, record_id, dirty_fields)
VALUES ('order', 42, ARRAY['status'])
ON CONFLICT (record_type, record_id) DO UPDATE
SET dirty_fields = ARRAY(
        SELECT DISTINCT unnest(outbox.dirty_fields || excluded.dirty_fields)
    ),
    updated_at = now();
```

Save the same order ten times in a minute and you get one row. There are no timers and no "don't process the same key twice in N seconds" logic, which is the kind of code that is always slightly wrong. **The debouncer is a [unique constraint](https://www.postgresql.org/docs/current/sql-insert.html)**, and Postgres is much better at this than I am.

Then, about once a minute, a worker wakes up, takes a bounded number of rows (on the order of a thousand, oldest first) and sends them to the cluster in bulk. Most of the time it takes far fewer. The limit is there for the bad days, so a backlog is a problem for search and not for everything else.

It looks simple enough, but there are three details worth explaining:

- **Deletes win.** By the time the worker runs, a deleted record is already gone, so there is nothing left to read. We write a tombstone before the delete commits, and a late update cannot bring the record back from the dead.
- **Not every change travels.** An order carries a copy of the customer's name, so renaming a customer means reindexing all of their orders. Fixing a typo in a note doesn't. The worker compares the fields that changed with the fields that were copied, and only touches the related records when they overlap.
- **Rows are checked again at the end.** If a record changed while the worker was busy with it, the row goes back to pending. Otherwise the row is deleted. An empty outbox means the index is up to date.

Is it perfect? No. If the bulk write succeeds and the related records fail in the middle, the row is retried and the main records are indexed twice. I accepted that one on purpose, since the alternative was failing the whole group and repeating the expensive part.

## Switching without stopping

Now, the part you probably came for. We did this twice, and the trick was the same both times: add the new path, let both run together, compare, and only then move.

### From the view to the cluster

The new code was only additive. The view kept answering searches as if nothing was happening, while every write also started to feed the index. In the background, we backfilled the old records in chunks, capped by both document count and size.

Before moving the reads, we compared. Count the records in Postgres, count the documents in the cluster, and look for the missing IDs in batches. All of this is read-only, so you can run it as many times as your anxiety asks for.

Then the reads moved, and the table behind the view stayed there for a few more months before we dropped it (just in case).

<div class="mermaid">
flowchart TD
    A[The view serves every search] --> B[Writes also feed the index]
    B --> C[Backfill old records in the background]
    C --> D[Compare both sides, read-only]
    D --> F[Move the reads to OpenSearch]
    F --> G[Keep the old table for a few months]
    G --> H[Drop it]
</div>

The result: searches went from around 3 seconds to milliseconds, over almost ten million records of different types.

### From one job per save to the outbox

I have to confess something: the outbox was not there from day one.

The first version queued one job per save. That meant one message and one database connection for every record that changed, and months later that was the dominant cost of the whole system. The indexing was fine. We were drowning in jobs.

So, same trick again. The code that detects changes kept its contract, the old jobs drained by themselves, and the new writes started to land in the outbox. Two commits, no flag day.

I believe it worked twice because of the cache idea more than because of the plan. When you can always rebuild the index from Postgres, going back stops being scary. The cluster is wrong? Delete the index and rebuild it. One record is wrong? Reindex that one and move on.

## Did I really need OpenSearch?

Honestly, this is the question I would ask if I were reading this. So I built a simulation to answer it: 9.6 million generated records of 20 types, one search view, and four ways of searching them on the same machine (4 vCPUs, 15 GB of memory).

> Note: every number in this section comes from generated data. For the real system, the only numbers are the ones above: from around 3 seconds to milliseconds.

![Median search time over 9.6 million generated records, for the view without indexes, with trigram indexes, with full-text indexes, and for OpenSearch. A third panel shows the median and the 95th percentile with 8 people searching at once](https://blog.ignaciobrasca.com/img/posts/2026-12-30-moving-search-out-of-postgres/search-benchmark.png)

In the first two panels each point is the median of 20 searches. The third one comes from a run with 8 clients at the same time, with the median and the 95th percentile. The scale is logarithmic, so each gridline is ten times slower than the one before it, and a tenant is one customer of the simulated product.

Without a text index, the view takes between 3.0 and 3.8 seconds to search across all the records. OpenSearch takes between 3 and 12 ms for every kind of search, and that includes going back to Postgres to load the records.

Now, look at the points in the middle, because they don't help my story: **with proper indexes, Postgres is under a second too**. With [trigram indexes](https://www.postgresql.org/docs/current/pgtrgm.html) the slowest median is 554 ms, and with [full-text search](https://www.postgresql.org/docs/current/textsearch.html) it is 440 ms. If you search for a record number across everything, full-text search is even faster than OpenSearch. And for a common word inside the largest customer, the winner is the view with no text index at all (6.5 ms).

So, why not add the indexes and go home?

Because **the problem was maintaining them**. The slow query was annoying, but keeping the indexing in Postgres in good shape was what really hurt, and it is the main reason I moved. You won't see it in the chart, because the simulation only measures searches. The upkeep is my own experience.

What the simulation does show are two places where the indexes had a harder time:

1. **Common words.** When a word appears everywhere, full-text search has to score every match before it can give you the best 20. That is where the 440 ms come from, against 10 ms in OpenSearch.
2. **Many people searching at once.** Here are 8 clients searching at the same time inside the largest customer of the simulation:

| | Searches per second | Median |
|---|---:|---:|
| View, no text index | 1.3 | 3.0 s |
| View + trigram indexes | 70 | 117 ms |
| View + full-text indexes | 30 | 56 ms |
| OpenSearch + Postgres lookup | 505 | 15 ms |

And remember that in the original design all of those searches land on the same Postgres that is taking the writes.

> Note: in the simulation everything fits in memory. With a bigger data set or cold caches, all of these times go up.

The code that generates the data, the searches and all the results are in [search-view-vs-index](https://github.com/Warkanlock/search-view-vs-index), so you can run it yourself and tell me where I got it wrong.

## Reading from something that can be wrong

OpenSearch gives us the hits in order, but the records you see on the screen come from Postgres. We take the IDs, load the records, and keep the ranking. If the index still remembers something that the database already deleted, nobody sees it.

The opposite case is the annoying one: you create an order, you search for it, and it's not there, because the worker hasn't run yet. For the lists where people would notice, we also read the records with a recent row in the outbox, straight from the database, and add them to the results.

## It will drift

You can do all of the above and the index will still drift. A retry can run out of attempts, and a mapping can be left behind. So the repairs run on a schedule, and we don't wait for someone to complain:

1. **In minutes:** [retries with backoff and jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), and a limited number of attempts per row before it is marked as failed and a metric fires.
2. **Every night:** a job compares the mappings in the code with the ones in the cluster, and recreates only the indices that are different.
3. **On a slower schedule:** another job looks for records that exist in Postgres but not in the cluster, and indexes exactly those.
4. **By hand:** tools to diagnose, remove orphans, requeue what failed, and rebuild an index from zero.

The nightly job exists because now every change to a searchable record is two changes, the record and its mapping, and someone will forget the second one.

Probably me.

## What it costs

Nothing here is free. Search is about a minute behind by design, and more than that if there is a backlog.

You also have more things to take care of. The view had exactly one way to fail: the database is slow. Now there is a cluster, a table, a worker, metrics, scheduled jobs and a handful of repair tools. My bet is that a lot of small, boring pieces you can observe are better than one clever query nobody can debug at 2am.

So far the bet is winning, but ask me again in a few years.

## Conclusion

There are no embeddings here, no vectors and no model. It's a table, a worker, and a bunch of repairs that run while I sleep.

If you are about to do something similar, my advice is to decide which side is the truth before writing any code. That decision is what let us run both systems together, compare them for as long as we wanted, and go back if something was off.

And before any of that, try the indexes. If they are enough, and maintaining them doesn't hurt, keep the view. Really.

## References

- [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox)
- [PostgreSQL: INSERT and ON CONFLICT](https://www.postgresql.org/docs/current/sql-insert.html)
- [Exponential Backoff And Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
