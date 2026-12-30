---
layout: post
title: "We don’t need to wait for your keys"
description: "Send me a sample response. I can emulate your API locally with datathor and start writing the integration while you sort out access."
date: 2026-12-30 11:15:00 -0500
author: "Ignacio Brasca"
categories: systems
tags:
    - datathor
    - api
    - testing
---

By the time you send me the API keys I'd like to have most of the integration written.

In [You already built that integration](/systems/2026/12/25/you-already-built-that-integration.html) I wrote the following.

> Now, imagine this situation: you open somebody else's API documentation, you get a token, you make the first request, and an object comes back.

I like how fast I got the token.

Let's say you run the shipping company from that post. I want to send my customers an email whenever you deliver a package.

While you figure out who can give me access to your sandbox, can you send me an example of what I get back when I ask for my shipments?

Please include one you haven't delivered yet.

If you don't have the documentation handy I'll send you the example myself.

```json
[
  {
    "id": 1,
    "deliveredAt":
      "2026-05-18T14:30:00Z"
  },
  {
    "id": 2,
    "deliveredAt": null
  }
]
```

What would you change?

I made up the `null`. For all I know you might omit the field altogether. Either way, I can start writing my end of the integration today.

I built [datathor](https://blog.ignaciobrasca.com/datathor/) to run your end of it on my machine.

```sh
uvx datathor serve
```

I paste the JSON in [Spec → From JSON](https://blog.ignaciobrasca.com/datathor/guides/Control-the-Mock.html#build-a-spec-from-a-response), set the path to `/shipments` and click **Run spec**. Of the ten shipments I got back, seven had been delivered.

Now, if I run my code twice against this server, how many emails should I send?

I would have said seven.

Let's say those seven packages belong to somebody who has been shipping with you for the last five years and signed up for my service ten minutes ago.

Should I send an email today about a package you delivered three years ago?

What I find quite funny is that I could have spent days waiting for your API keys to answer a question that has absolutely nothing to do with you.

While I'm at it, I can ask datathor to return a `200` and [drop the connection](https://blog.ignaciobrasca.com/datathor/guides/Make-the-API-Fail.html) before sending the body.

I'll spare you that email.

Anyways, once I get the keys I'll check what you actually send me for that second shipment.

You do have one in the sandbox, right?
