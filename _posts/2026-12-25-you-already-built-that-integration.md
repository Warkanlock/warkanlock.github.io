---
layout: post
title: "You already built that integration"
description: "The documentation of an API changes every month. Which of your old answers about it do you have to give again?"
date: 2026-12-25
author: "Ignacio Brasca"
categories: systems
image: "https://blog.ignaciobrasca.com/img/gallery/i00041.JPG"
tags:
    - api
    - integrations
    - research
---
{% include mermaid.html %}

## Introduction

I have always liked modular components, so after reading [How Big Things Get Done](https://www.panmacmillan.com/blogs/general/the-worlds-most-successful-big-projects) I was even more hyped to write about what I believe is the way to go: modular interfaces that let different components talk to each other. The book has a great question for this: "what's my Lego?"

![Two dogs resting on the grass next to the water](https://blog.ignaciobrasca.com/img/gallery/i00041.JPG)

Nowadays, services (which are not precisely systems) and software implementations get fuzzy and dizzy once you go into the specifics and the concepts intertwine. With the rise of AI, we have to come up with our own terms whenever we need to build something that we already built. But you won't build your payments from scratch, or the infrastructure to deploy to the cloud. Otherwise you will end up building a bicycle every single day you wake up, for the sake of it.

A few years ago the discussion was about which language to choose, or typing styles, or naming conventions, or even about things that are [not important at all](https://en.wikipedia.org/wiki/Law_of_triviality) when it comes to solving real problems.

It's entirely because of this that I believe integrating your modular component with the real world, and making it communicate on its own terms, unleashes the real power of whatever you are building.

A piece of software is a living organism, and because of that we need to keep it from [rotting](https://en.wikipedia.org/wiki/Software_rot). From the moment we release it, we have to support it until the end of time.

Now, imagine this situation: you open somebody else's API documentation, you get a token, you make the first request, and an object comes back. You believe it's the one you want.

OK, done, we are connected.

Let's say your company depends on these objects, and let's call them shipments. You start to shape the system on top of them, and you come up with a fancy organization on your end. You end up with fields, and each field has a domain, a type and a potential value.

After a few days of using this interface, you find out that the company is about to close a new deal: a new (huge) customer who will make your revenue spike. You talk with your manager and, after a few hours, you realize that your entire communication layer depends on your only customer (a huge one as well), who had a "clearer" vision of what they wanted. Their shipment became your shipment, when it should have been the other way around.

Microsoft's architecture documentation has a name for the piece that was missing, the [anti-corruption layer](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer), an idea that comes from Eric Evans. It's an adapter between two systems that don't give the same meaning to things. It translates, so what happens outside doesn't decide how you design the inside, which is where [your business rules live](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/ddd-oriented-microservice).

So you read for a while, you decide, and you write down the specs and the requirements from both ends, functional and non-functional. You write the code (now at a blazingly fast speed), it works like a charm, call it a day.

<div class="mermaid">
flowchart LR
    A[First customer's API] --> B[Adapter]
    C[Second customer's API] --> D[Adapter]
    B --> E[Your shipment]
    D --> E
</div>

Then next month there is a new version of the documentation. And not only for the first integration you built, but also for the tool of the second customer, the one you have been using since they were onboarded.

Now you have two surfaces, and two customer support teams to reach out to when something goes south.

GOTO 1.

## The code is not the problem

The adapters are the easy part, and today you can generate most of them. The hard part is what you decided while writing them.

Look at one field. The first customer sends a `weight`, and there is no unit anywhere in the documentation. Is that with the box or without it? Kilograms or pounds? You read, you ask, and you write it down: *use `weight`, and assume kilograms*. The second customer sends `gross_weight` and `net_weight`, so now the question is a different one, and so is the answer.

It doesn't have to be a shipment, by the way. An employee, a support ticket, a calendar event: every record has two or three questions like these, for every customer, and somebody has to answer them by hand. What bothers me is not answering them. It's answering them *again*, each time one of the two publishes something.

I ended up writing [an essay about that](https://www.researchgate.net/publication/419810611_Compiling_API_Documentation_into_Connectors_with_Selective_Invalidation_of_Human_Approvals). It has 17 pages, a proof and an appendix (sorry), so this is the version I would tell you over a coffee.

## My first idea was a hash

My first design did the obvious thing. You approve an answer, you save a hash of the documentation next to it, and if the hash changes, the question opens again.

It's safe, and I was fine with it until I looked at how often documentation changes. Somebody fixes a typo in an endpoint you don't even use, and all of your answers are open again.

So I took eight public APIs, went through up to five years of their history, one version per month, and counted. With each new version, the hash reopened 99.7% of the answers. Basically, all of them, every time.

And I know myself. If a tool asks me the same 300 questions every month, by the third month I'm clicking "approve" without reading. With two customers, by the second.

OK, so hash only the endpoint you use and whatever it references? Better, 44.8% on average. But in the payments API it was 99.9%, because in there everything references everything.

## Remember what you looked at

The idea that worked is a bit simpler to say than to build: **save what you looked at when you answered, and ask again only if that changed**.

For the shipments of the first customer, it's something like this:

```plaintext
question: how much does a shipment weigh?
answer:   weight, in kilograms

looked at:
  search "weight fields"  -> [weight]
  type of weight          -> number
  search "unit fields"    -> nothing
```

When a new version arrives, we look at the same things again. If we see the same, the answer is still good and nobody has to be bothered. Each customer has their own list, so a new version from one of them never touches the answers about the other.

<div class="mermaid">
flowchart TD
    A[New version of the documentation] --> B[Repeat what each answer looked at]
    B --> C{Same results?}
    C -->|yes| D[Keep the answer]
    C -->|no| E[Ask a person again, and show what changed]
    A --> F[Changes that no answer looked at]
    F --> G[Put them in a report]
</div>

The last line of the example is my favorite part of the whole essay. We searched for a unit and we found **nothing**, and that nothing is the only reason why we assumed kilograms.

If the first customer's API adds a `weight_unit` field tomorrow, `weight` is exactly the same as before. A list of "the fields I use" would not notice anything. But the search that returned nothing now returns something, so the question opens again.

I would love to say I invented this. I didn't. Compilers were [skipping work this way in 1986](https://doi.org/10.1145/5956.5959), databases have worried about rows that don't exist yet [since the seventies](https://doi.org/10.1145/360363.360369), and [redo](https://cr.yp.to/redo/honest-nonfile.html) remembers the files that were *not* there. The difference is who repeats the work. There it's a machine, and here it's you, on a Tuesday, with other things to do.

## The day "nothing" was a bug

Honestly, the funny part is that I got the "nothing" wrong myself.

In my prototype, "I searched and found nothing" and "the place where I was searching is gone" returned the same empty result. So when a provider renamed the list where the records were, my code looked at it, saw nothing, remembered that last time it also saw nothing, and said that everything was fine.

It wasn't fine, and it happened 11 times.

Then there was a second one. A few decisions, like which endpoint a record comes from, were made without writing them down. That's the only rule this idea has, and I broke it. 132 answers were kept when the recommendation had already changed.

I found both because I had tests that didn't trust the saved reads. If you build something like this, start with those.

> The numbers below are from after the fixes. If you are wondering, in five years of files there was also one month I had to skip, because the provider published a JSON that wasn't valid JSON. It made me feel better.

## Does it work?

This is how many answers were reopened with each new version, on average:

| What you save with each answer | Answers reopened |
|---|---:|
| A hash of the whole document | 99.7% |
| A hash of the endpoint and what it references | 44.8% |
| A hash of what we know about that record | 19.6% |
| Only what the question looked at | 5.3% |

The fair comparison is between the last two, since both work with the same facts: 3.7 times fewer questions. If you also ignore the changes in the descriptions, it goes from 10.4% to 1.8%.

Should you ignore them? It depends. Most of the time it's just somebody improving the wording, but "this weight is now in grams" is also just a description. I would keep them wherever a mistake is expensive and hard to undo.

## What it doesn't do

If this was somebody else's essay, I would read this part first:

- **No people took part.** The answers came from rules. I can tell you how many questions come back, but not if people answer them better.
- **A wrong answer stays wrong.** If you chose the wrong field and nothing changed around it, nobody will ask you again.
- **You still have things to read.** The changes that no answer looked at go to a report, and part of it are notices that say "something changed here, but I can't tell you what". On average, 40.9% of the records had one of those in each version.
- **If you only want to avoid broken code, you don't need any of this.** A simple list of the fields you use caught every case of broken code in my test. What it missed was the better candidate that showed up later: when the recommended answer changed, that list didn't notice 58.7% of the time.

That last one hurt a bit to write, but it's true.

## Conclusion

If your system talks to something you don't control, you can take the idea and leave the 17 pages:

- Put an adapter between their world and yours, one for each customer, and keep your own definition of a shipment.
- Save the answer together with what you looked at.
- Save the searches that found nothing too, and make sure "nothing" and "gone" are different things.
- When something changes, show the difference and not the whole question again.
- Report what nobody looked at, or silence will look like "all good".

Then a third customer is one more adapter and one more list of answers. You already built that integration, and the other one too. You should only have to answer for the part that changed.

## References

The essay:

- Brasca, I. (2026). [Compiling API Documentation into Connectors with Selective Invalidation of Human Approvals](https://www.researchgate.net/publication/419810611_Compiling_API_Documentation_into_Connectors_with_Selective_Invalidation_of_Human_Approvals)

Building in modules:

- Flyvbjerg, B., & Gardner, D. (2023). [How Big Things Get Done](https://www.panmacmillan.com/blogs/general/the-worlds-most-successful-big-projects)
- Microsoft. (n.d.). [Anti-corruption Layer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer)
- Microsoft. (n.d.). [Designing a DDD-oriented microservice](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/ddd-oriented-microservice)

Where the idea comes from:

- Tichy, W. F. (1986). [Smart recompilation](https://doi.org/10.1145/5956.5959)
- Eswaran, K. P., Gray, J. N., Lorie, R. A., & Traiger, I. L. (1976). [The notions of consistency and predicate locks in a database system](https://doi.org/10.1145/360363.360369)
- Bernstein, D. J. (n.d.). [Target files depend on nonexistent files](https://cr.yp.to/redo/honest-nonfile.html)
- Mokhov, A., Mitchell, N., & Peyton Jones, S. (2020). [Build systems à la carte: Theory and practice](https://doi.org/10.1017/S0956796820000088)
- Hammer, M. A., Phang, K. Y., Hicks, M., & Foster, J. S. (2014). [Adapton: Composable, demand-driven incremental computation](https://doi.org/10.1145/2594291.2594324)

People working on approvals that expire:

- Bindschaedler, L., Kossmann, F., Liu, C., & Mohoney, J. (2026). [Guarded commits: Transactional human approvals for LLM workflows](https://arxiv.org/abs/2610.00037)
- Tiwari, O. S., Vass, T., & Singh, G. D. (2026). [Assay: Claims that decay with the code](https://arxiv.org/abs/2609.36170)
- Gerrit Code Review. (n.d.). [Review labels](https://gerrit-review.googlesource.com/Documentation/config-labels.html)

APIs and how they change:

- Serbout, S., & Pautasso, C. (2023). [An empirical study of web API versioning practices](https://doi.org/10.1007/978-3-031-34444-2_22)
- Knoche, H., & Hasselbring, W. (2021). [Continuous API evolution in heterogenous enterprise software systems](https://doi.org/10.1109/ICSA51549.2021.00014)
- Lazar, K., et al. (2025). [Generating OpenAPI specifications from online API documentation with large language models](https://doi.org/10.18653/v1/2025.acl-industry.18)
- oasdiff contributors. (2026). [oasdiff](https://github.com/oasdiff/oasdiff), the tool I used to check my results against somebody else's
