---
layout: post
title: "Every webhook is a row"
description: "A webhook looks like one HTTP call until somebody asks if you sent it. How a table in Postgres answers that, a small benchmark, and the gap I would fix next."
date: 2027-01-06
author: "Ignacio Brasca"
categories: systems
image: "https://blog.ignaciobrasca.com/img/gallery/i00053.jpg"
tags:
    - postgres
    - webhooks
    - architecture
---
{% include mermaid.html %}
<script src="https://blog.ignaciobrasca.com/assets/scripts/webhook-figures.js" defer></script>

## Introduction

A webhook is the kind of feature you say yes to in a meeting without thinking.

A customer gives you a URL, something changes on your side, you POST a bit of JSON to it. That's it. I could write it in an afternoon, and so could you. A `try`, a `catch`, call it a day.

Then somebody asks: "hey, did you send it?"

And now you have a problem, because you don't know. Maybe their server was down. Maybe it took ten seconds to answer and you gave up. Maybe it returned a 200 and lost the message, and maybe there was a typo in the URL since the very first day. You open the logs, you search for a while, and the best thing you can say is "probably".

I didn't want to answer "probably", so I ended up building something bigger than an afternoon.

![People sitting on the benches of a sunny street, waiting](https://blog.ignaciobrasca.com/img/gallery/i00053.jpg)

In [the previous post](https://blog.ignaciobrasca.com/systems/2026/12/30/moving-search-out-of-postgres.html) I wrote about moving search out of Postgres with a table in the middle. This is the same trick, except that now the other side is somebody else's server. That changes everything, since I can rebuild my own index any time I want. I cannot rebuild a customer.

> Same rule as last time: everything here is customers and orders, the code is simplified, and a few details of the security side are missing on purpose.

## A webhook is a row

The whole system fits in one sentence: **everything we send, we log first**.

Before any HTTP call there is a row in a Postgres table. The row knows which event it is, who it is for, in what state it is (pending, processing, delivered or failed), how many times we tried, when to try again, and what the other side said the last time. A worker takes the row, makes the call, and writes the result back in the same place.

<div class="mermaid">
flowchart TD
    API[Our API] -->|records, audit log, deliveries| DB[(Postgres)]
    API -->|wake up| BR[Broker]
    BR --> W[Workers]
    DB <-->|claim, record| W
    J[Sweeper and disabler, on a schedule] -->|due rows, dead endpoints| DB
    J -->|wake up| BR
    W -->|signed POST| C[Customer's server]
</div>

Yes, there is a message broker in there. Its only job is to wake up the workers. If it loses a message, nothing happens: the row is still in the table, and a job that runs on a schedule (we call it the sweeper) will find it.

And the customer can read this table too, through the API. If a delivery failed for good, they see the status code and the last error. No more "probably".

## The same event, twice

Now, if you retry, sooner or later you will send the same thing twice.

Why? Because the worker sends the POST, the customer receives it, and the worker dies right before writing down that it worked. From our side that looks exactly like a failure. So we send it again.

There is no way around this one, [it's a very old problem](https://en.wikipedia.org/wiki/Two_Generals%27_Problem). What you can do is make the second one easy to recognize. The ID of each event is not random, it's a [version 5 UUID](https://www.rfc-editor.org/rfc/rfc9562.html), which is basically a hash of what happened:

```python
event_id = uuid5(NAMESPACE, f"{subscription_id}:{event_type}:{record_id}:{audit_entry_id}")
```

Same change, same ID. Today, tomorrow, or after a restart.

On our side there is a unique index on it, so creating the same delivery twice leaves one row. On their side the ID comes with the event, and they can ignore the ones they already saw.

The body, by the way, is tiny. It says "order 1042 was updated" and nothing else. Do you want the order? Ask the API for it.

## Never wait for a stranger with a lock in your hand

If I had to review somebody's webhook code and I could only look at one thing, I would look at this. Mine included.

The obvious worker locks the row, sends the POST, saves the result, and commits. It works like a charm, until one customer's server decides to take ten seconds to answer. Now you have a database connection doing nothing for ten seconds. Multiply that by every delivery going to that server and you run out of connections, and your own API goes down because *somebody else's* server is slow.

So the work is split in three:

1. **Claim.** Take the row, mark it as processing, commit. A few milliseconds.
2. **Send.** Sign it and POST it, with a timeout of 10 seconds and no database connection at all.
3. **Record.** Lock the row again and write what happened.

The first step is a query like this one:

```sql
SELECT id FROM delivery
WHERE state = 'pending' AND next_attempt_at <= now()
ORDER BY next_attempt_at
LIMIT 1
FOR UPDATE SKIP LOCKED;
```

[`SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html) is the important part. If another worker already has that row, take the next one instead of waiting in the queue.

And if the worker dies in the middle? The row stays in "processing", and after 15 minutes the sweeper takes it back. What the customer sees depends on the exact moment. Drag the red line and kill the worker yourself:

<figure class="wf" data-figure="crash">
<img src="https://blog.ignaciobrasca.com/img/posts/2027-01-06-every-webhook-is-a-row/crash.png" alt="Timeline of one delivery where the worker dies after the POST and before saving the result, so the customer receives the event twice with the same ID">
<figcaption>One delivery, from left to right. The times are not to scale, 15 minutes would be a very long picture.</figcaption>
</figure>

The interesting place is the middle. The customer already has the event and we don't know it, so they get it again. This is why the ID matters.

There is also a limit on how many deliveries can go to the same endpoint at the same time. When it's full, the row goes back to pending and we don't count the attempt. It would be unfair, we never even called them.

## Is it really that bad?

I wanted to see it instead of believing it, so I ran a small simulation: a real Postgres, fake data, and one pool of 10 connections shared by 40 delivery workers and an API that receives 100 small requests per second. If a request waits more than 3 seconds for a connection, it fails. The only thing I changed was how long the customer's server takes to answer.

Before the numbers, play with it. This is a model of the same setup, running in your browser. Make the customer slower, and then release the lock:

<figure class="wf" data-figure="pool">
<img src="https://blog.ignaciobrasca.com/img/posts/2027-01-06-every-webhook-is-a-row/pool.png" alt="Model of an API and 40 delivery workers sharing 10 database connections. The workers hold all the connections while they wait for the customer, and the API requests pile up">
<figcaption>Blue dots are requests to your API, and they turn red while they wait. After 3 seconds they give up. When you hold the lock, the connections leave with the workers and stay with them until the customer answers. The speed of the envelopes is only for show.</figcaption>
</figure>

It's that bad. And these are the numbers I measured with the real Postgres:

![API response time when the lock is held during the POST and when it is released before it, for customer servers that answer in 50 ms, 250 ms, 1 s and 5 s](https://blog.ignaciobrasca.com/img/posts/2027-01-06-every-webhook-is-a-row/slow-receiver.png)

The real one is a bit worse than the model. With the lock held, a customer that takes 250 ms to answer (which is a perfectly normal server!) is enough to take the 95th percentile of our API to 2.1 seconds. At one second, every single request fails. With the lock released, it stays under 4 ms in the four cases, and the API never notices.

To be fair, this only happens when you have more workers than connections. I tried the 5 second case again with 5 workers and nothing broke, since half of the pool was always free. So you can have this bug for years and not know it, until the day somebody adds more workers to go faster.

## When to give up

All the retry rules live in one method, on the model. The task queue comes with its own retries and they are turned off, because having two places deciding when to try again is how you end up debugging on a Friday.

| They answer | We do |
|---|---|
| 2xx | Delivered, done |
| A permanent error, like 401, 404 or 410 | Failed, we don't insist |
| 429 with a [`Retry-After`](https://developer.mozilla.org/docs/Web/HTTP/Headers/Retry-After) | We come back when they said, even after 5 attempts |
| 429 without it, 5xx, timeouts, connection errors | Try later, up to 5 attempts |

The waits are 10, 20, 30 and 40 minutes. It's not exponential and it has no [jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), and yes, I know what the books say. The search system does have both. But here the usual suspects are a server that is down or a wrong configuration, and for those "try a bit later, a few times" is enough.

This is the whole life of a row:

<div class="mermaid">
flowchart TD
    A[An order changes] --> B[The transaction commits]
    B --> C[(One row per subscription)]
    C -->|a worker claims it| D[Sign and POST]
    D --> E{What did they answer?}
    E -->|2xx| F[Delivered]
    E -->|down, slow or busy| G[Pending, try later]
    G --> C
    E -->|wrong URL, no access| H[Failed]
    D -->|worker dies before saving| I[Sweeper takes the row back]
    I --> C
</div>

A 404 is most likely a typo, and retrying a typo doesn't fix it. For the same reason, an endpoint that has been failing for 5 days in a row gets disabled, and a person has to turn it on again.

## Things nobody tells you

Every request is signed with a secret and carries a timestamp, so the customer can check that it's really us and that it's not an old request somebody is sending again. We show the secret once. If you lose it, you create another webhook. That part is well documented everywhere.

These two, not so much:

- **The URL is user input.** Somebody can register an address that lives inside your own network, and your server will happily go and visit it. It's called [SSRF](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html). Check the URL when they register it, and check it again every time you send.
- **Your libraries talk behind your back.** Our observability libraries add tracing headers to every request that goes out, and "every request" included the ones going to customers. There was nothing in our code about it. You only find this one by looking at the request on the wire, and now we remove those headers before sending.

## Why not the same table as search?

If you read the previous post this should sound familiar. A row, a worker, a sweeper, and zero trust in the broker. So why two tables?

This is my favorite part of both systems, since they look the same and they are not:

| | Search outbox | Webhook log |
|---|---|---|
| One row per | Record | Event and subscription |
| Ten saves in a minute | One row | Ten rows per subscription |
| When it's done | The row is deleted | The row stays |
| The question it answers | Is the index up to date? | Did we tell them, and what did they say? |

Search only cares about how the record looks at the end, so ten saves can become one. The customer might care about each one of the ten, so we keep them all. **You can merge work, but you can't merge history.**

## The gap

Now, the part I would fix next.

The search outbox writes its row *inside* the transaction. Either the change and the row exist together, or none of them do. The webhook rows are created right *after* the commit. I like what we get from that: a change that was rolled back never sends anything, and saving an order doesn't have to wait while we look for who is subscribed.

But what if the process dies exactly in between?

The order changed, the customer was never told, and there is no failed row to look at. The sweeper can't help here, since it only finds rows that exist. We are back to "probably".

The textbook answer is to do what search does and move the insert inside the transaction. It works, but then a problem with webhooks can stop somebody from saving an order, and I don't want to have that conversation either.

There is another way. **This is an idea, it's not part of the real system.** Remember the ID was calculated and not random? One of its ingredients is the audit entry. So we can walk the audit log and calculate which deliveries *should* exist, even if nobody wrote them down:

<div class="mermaid">
flowchart TD
    A[(Audit log)] -->|recent changes| B[Who was subscribed at that moment?]
    B --> C[Calculate the ID of each delivery]
    C --> D{Is there a row with that ID?}
    D -->|yes| E[Nothing to do]
    D -->|no| F[Insert it as pending]
    F --> G[The normal worker sends it]
</div>

In practice you don't even have to ask if the row is there. Insert all of them, and the unique index throws away the repeated ones. You can run it every hour, or twice by mistake, and nobody receives anything new because of it.

Try it. Kill the process a few times, and then run the job twice:

<figure class="wf" data-figure="gap">
<img src="https://blog.ignaciobrasca.com/img/posts/2027-01-06-every-webhook-is-a-row/gap.png" alt="Changes in the audit log with a webhook row below each one, except one where the process died before creating the row">
<figcaption>Each column is a change. The top is saved with the change itself, the bottom is created right after. Amber means the job recovered it.</figcaption>
</figure>

I tried this one in a simulation too. 10,000 changes, up to three subscribers each, and a process that dies in the worst possible moment 1% of the time. We lost 273 deliveries out of 25,000. The job found the 273 in the first run, and nothing in the second one, which is exactly what you want from a job like this: to be bored.

It's not free, though:

- The audit entry has to be saved in the same transaction as the change. If not, I just moved the gap to another table.
- It has to know when each customer subscribed. If not, a new customer receives a nice package of old events on the first day.
- Some older parts of the code create events without an audit entry, and those do get a random ID. There is nothing to calculate there.

What I like the most is that it counts. Each row this job inserts is an event we would have lost, so after a few months I would know if I was solving a real problem or just being paranoid.

## What we don't promise

- **Exactly once.** You might get the same event twice. Check the ID.
- **Order.** A retry can arrive after a newer event. If the order matters to you, ask the API how things are now.
- **Being on time.** If your server was down for an hour, your events are late.

I prefer to write this in the documentation than to explain it in a call.

## Conclusion

If you send a few webhooks a day to a system that is also yours, make the HTTP call and go home. You don't need any of this.

But if the other side belongs to somebody else, this is what I would do, in this order:

- Write the row first, then send.
- Give each event an ID you can calculate again. This one is hard to add later, when your customers already saved the old ones.
- Don't hold a lock while you wait for them.
- Put the retry rules in one place, and know when to stop.
- Have something that goes back and checks.

None of this is new, and there is nothing clever in it. It's a table and a couple of jobs. But the next time somebody asks "hey, did you send it?", I can open the row and read the answer.
