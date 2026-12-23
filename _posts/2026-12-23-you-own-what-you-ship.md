---
layout: post
title: "You own what you ship"
description: "We built an agent that reviews our code and goes looking for bugs. The merge is still ours."
date: 2026-12-23
author: "Ignacio Brasca"
categories: systems
image: "https://blog.ignaciobrasca.com/img/gallery/i00016.jpg"
tags:
    - ai
    - agents
    - code-review
---
{% include mermaid.html %}

## Introduction

About a year ago we started to take agents seriously. We used them to move faster and to hand off the boring parts, while leaving the actual thinking to the engineer.

That worked well, until I looked at the review queue.

The more code our agents wrote, the more code somebody had to read, and that somebody was us. We have a motto for this: **you own what you ship**, from the first line of code to the moment you merge on a green CI. Easy to say when you typed every line yourself. Not so easy when you didn't.

So I started spending weekends on an experiment. At first it was just a prompt. Every pull request opened in those days got two reviews from me, a manual one and an automated one, and the automated one kept catching things I could easily overlook.

Eventually I put a simple, good enough interface on top of it, to absorb some of the load from the never-ending stream of pull requests. We called it *the resolver*.

> The numbers in this post are approximate. Read them as orders of magnitude, not as a benchmark.

![A few people in front of the gate of an old stone building](https://blog.ignaciobrasca.com/img/gallery/i00016.jpg)

## Why not just buy one

We looked for something off the shelf first. Honestly, I didn't want to build this unless I had to.

Everything we tried fell short on cost or on fit. The paid tools charged more for every pull request, which was exactly the thing we were trying to have more of, so we were basically taxing our own velocity. One of them was costing several thousand dollars a month. The resolver costs a few hundred, for a few dozen engineers.

The self-hosted ones came with an opinion about how you should work, and adopting the tool meant adopting the opinion. We already had a workflow, and we liked it.

By the end of that search we knew what we needed:

1. **Huge pull requests, reviewed precisely.** Most tools truncate, sample, or drift into generic comments once the diff stops fitting in the context window.
2. **Business context.** A reviewer that only sees the diff can tell you plenty about the code, but not always why a check matters, or what a field means to the person using it.
3. **Context from everything else.** The ticket, the previous incident, the related issue.
4. **Control.** If the way we work changes, the tool changes with it.

None of them did all four. So, weekends.

## The three rules

Before the architecture, the rules. We have three, and the resolver was built around them:

1. Don't discuss agent-generated code. It's a waste of time.
2. Trust your gut. Never merge something you don't understand.
3. Don't be too smart with the design. Keep it simple unless the abstraction is necessary.

The first one sounds weird in a post about reviewing generated code, so let me explain it. Review it, of course. What I don't want is two engineers arguing about it for longer than it took to create it in the first place. If you get to that point, throw it away and generate it again.

The second one is the one that shaped the whole system. The agent can read, comment, reproduce a bug and propose a fix, but someone who understands the change has to press the button. I wrote something similar in [Building with direction](https://blog.ignaciobrasca.com/systems/2026/10/30/building-with-direction.html): the owner has to be a person, a specific one, and not a process.

I don't care about being able to say "our agent ships X% of our code". An agent will never understand what a customer wants as well as the person who has been doing the work.

## The architecture

The resolver has four pieces: a review pipeline, an attack mode (I will come back to this one), the connectors to other systems, and the internal knowledge. You can work on one of them without touching the rest.

<div class="mermaid">
flowchart TD
    U[Chat or dashboard] --> R[Review pipeline]
    P[Production errors] --> A[Attack mode]
    C[Connectors: tickets, incidents, related issues] --> R
    C --> A
    K[(Internal knowledge)] --> R
    K --> A
    R -->|findings| H{An engineer decides}
    A -->|pull request with a fix| H
    H --> M[Merge]
</div>

Review and attack mode don't talk to each other. That was deliberate: most of the time you want to know if a pull request is worth your attention before doing anything else with it. If it's slop, we just close it.

### How a review runs

You ask for a review from the chat or from the dashboard, and from there it goes through four stages.

<div class="mermaid">
flowchart TD
    A[Pull request] --> B[Prepare: check out the branch, split it if needed]
    K[(Previous fixes and known patterns)] --> C
    B --> C[Review: look for problems]
    C --> D[Challenge: a second pass checks the draft]
    D --> E{Decide: a person reads the findings}
    E -->|send| F[Comments on the pull request]
    E -->|drop| G[Discarded]
</div>

**Prepare.** The resolver checks out the branch into its own [git worktree](https://git-scm.com/docs/git-worktree), so the reviewer reads the real code and not a patch floating in the void. If the pull request is too big, it gets split by file.

**Review.** The reviewer gets the diff, the branch, and the slice of our knowledge that applies: previous fixes, failed attempts, patterns, rules we learned the hard way. Not the whole repository. If reading the code is not enough, it starts a short-lived container, runs the check there, and tears it down.

**Challenge.** The first answer of a model is a draft, so another pass reads it and refines it, replaces it, or clears it completely. Then an architecture pass looks for similar code in the repository, to see if the new one is drifting away from it.

**Decide.** Nothing gets posted until someone sends it. You can send everything, drop the noise, approve, or ask for changes, and the review goes out under your name. It's your review, the resolver just did the reading.

> A quick note about that last one: we also have one repository where a bot does the whole thing alone and signs as itself. Same harness, different workflow.

### Not every step needs the expensive model

At first I called this a "mixture of experts", but [that name is already taken](https://en.wikipedia.org/wiki/Mixture_of_experts) and it means something else. What we do is simpler: every step declares what kind of model it needs.

| Kind of work | Model |
|---|---|
| Reading a lot and collecting evidence | Fast and cheap, with tools |
| Checking a draft | Fast and cheap, no tools |
| Judging the design | Stronger, with a small input |
| Small mechanical edits | One tuned for small edits |

Most of a review is high volume and low judgment, and a cheap model is good enough for that. The strong one only sees what survives the previous steps.

This is the whole cost story. There is a dashboard with what each fix attempt spent, yes, but the money is saved in the routing, long before anyone looks at a dashboard.

## Attack mode

Reviewing is defensive. Attack mode does the opposite: the resolver goes looking for work.

It takes the unresolved errors from production, usually with a stack trace, adds the context from the ticket, filters out the duplicates, scores how difficult each one looks, and attacks the easy ones first.

<div class="mermaid">
flowchart TD
    A[Unresolved production errors] --> B{Duplicate work?}
    M[(Past fixes)] --> B
    B -->|yes| C[Skip]
    B -->|no| D[Score the difficulty, easy ones first]
    D --> E[Write the fix in its own worktree]
    E --> F[Verify it in a container]
    F --> G[Open a pull request]
    G --> H{An engineer reviews it and takes ownership}
    H -->|merged| M
</div>

The hard part of fixing a production bug is almost never the patch. It's reproducing it, and knowing which of the forty exceptions in your dashboard actually matters. So the resolver handles that part first. In one weekend it closed dozens of bugs by itself.

Every fix also goes to the internal knowledge. When the same kind of exception comes back, the resolver compares the error type, the files, the title and the description against what we already shipped. Why? Because otherwise you end up solving the same problem twice with three different implementations.

And then it stops. It opens a pull request like anyone else, with a label that says where it came from, and waits. No push to `main`, no auto-merge on green. The second rule doesn't get an exception just because the author was a machine.

## The day it went down

I didn't realize how much I relied on the resolver until the day it went down and my review queue started to grow.

That was the signal. I reshaped the architecture into something production-grade, and from there it kept growing: errors, tickets, a chat, reviews on demand. Eventually the entire engineering team was using it to help them decide whether to merge, on more than a thousand pull requests a month.

There is a trap here, and it has a name: [automation bias](https://en.wikipedia.org/wiki/Automation_bias). If the tool is right often enough, you stop reading. So every pull request has to come with an artifact, some proof that you know how to use the feature, or that the bug is really gone. The resolver checks that the artifact is there. Making it is still on you.

## Tests are a bit old school

Now, how do you know the code is good? The usual answer is a testing threshold. Pick a percentage, and nothing merges below it.

In my opinion, this is getting old. Dijkstra said it in 1972, in [The Humble Programmer](https://www.cs.utexas.edu/~EWD/transcriptions/EWD03xx/EWD340.html):

> "Program testing can be a very effective way to show the presence of bugs, but is hopelessly inadequate for showing their absence."

And he was talking about humans. Now the same agent writes the code and the tests, with the same blind spots in both, and we spend a lot of cycles running them to feel good about it.

The alternative is formal verification: you write what must always be true, and a tool proves it. For example, let's say two agents are discussing a fix and we want them to stop at some point. In [Dafny](https://dafny.org/), a programming language with a verifier inside, it looks like this:

```dafny
method NextRound(round: nat, limit: nat) returns (next: nat, stop: bool)
  requires round <= limit
  ensures next <= limit
  ensures stop <==> round == limit
{
  if round == limit {
    return round, true;
  }
  return round + 1, false;
}
```

The `ensures` lines are the promise: we never go over the limit. Dafny proves it for every possible `round` and `limit`, without running anything. If you replace that `if` condition with `false`, it doesn't verify anymore:

```plaintext
Error: a postcondition could not be proved on this return path
```

Dafny is one of them. There are more around:

- [Bend](https://github.com/bendlang/bend) lets you write the laws your program can't break, and asks for a proof every time the code is edited. It's young, and they say it themselves: expect bugs.
- [Spock](https://github.com/leostera/spock), not the testing framework with the same name, checks a model of your system and can compare it later with the logs of a real run.
- [Alloy](https://alloytools.org/) is a language to describe the design itself, before there is any code. You write what should hold, and its analyzer looks for a counterexample. It only searches up to a size you choose, so it's not a full proof.

Of course, a proof is only as good as what you ask it to prove. Write the wrong promise and you will get a beautiful proof of the wrong thing. But I prefer to spend my time arguing about *what must be true* than reading thousands of generated lines.

## What we got wrong, and what comes next

If I had to start again today, I would do these four differently:

1. **Verification.** Our reviewer is a model with an opinion, and some tests behind it. For the parts that can't fail, I want a proof attached to the pull request.
2. **Isolated and fast preview environments.** We have a container that runs a check. I want the whole product running for every change, isolated from the rest, and fast enough that people actually open it.
3. **Agents that talk to each other.** I said keeping review and attack mode apart was deliberate. Today I would connect them with a protocol: one proposes, the other one objects, both with evidence, and with a limit of rounds. The first rule is for them too.
4. **A better knowledge center.** We store fixes and search for the ones that look similar, but similar doesn't mean correct. I want one source of truth, the same one for people and for agents.

## Conclusion

Basically, if you are thinking about building something like this:

- Look for something off the shelf first. If it fits the way you work, take it and enjoy your weekends.
- Decide where the agent stops before you decide which model to use.
- Send the boring steps to the cheap models.
- Remember every fix, or you will pay for it again.
- Ask people for proof that they understood the change. Ask the machine for proof too.

This is a good moment to build tools that make your workflow replicable, not tools that replace you.

The agent can write it, review it and fix it. You still own it.
