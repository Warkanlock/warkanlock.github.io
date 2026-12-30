---
layout: post
title: "We don’t need to wait for your keys"
description: "How much of an integration can you write while you wait for API access? I built datathor to emulate the provider’s end of it."
date: 2026-12-30 11:15:00 -0500
author: "Ignacio Brasca"
categories: systems
tags:
    - datathor
    - api
    - testing
---

In [You already built that integration](/systems/2026/12/25/you-already-built-that-integration.html) I wrote the following.

> Now, imagine this situation: you open somebody else's API documentation, you get a token, you make the first request, and an object comes back.

I like how fast I got the token.

Depending on who you're dealing with, by the time you get the token you might have built the entire integration.

I'm also assuming there's documentation.

Going back to the shipments in that post, let's say I want you to send me an email whenever a package is delivered to my house. The shipping company sent you one example. The package has already been delivered.

What do you get back for one that's still on its way?

I built [datathor](https://blog.ignaciobrasca.com/datathor/) to emulate the provider's API locally while I wait for an answer.

```sh
uvx datathor serve
```

In the dashboard I go to [Spec → From JSON](https://blog.ignaciobrasca.com/datathor/guides/Control-the-Mock.html#build-a-spec-from-a-response) and paste the following.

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

I made up the second shipment. For all I know they might omit the field altogether.

If I don't have the documentation either, I'd probably make up both and send them over. At least for me it's a lot easier to answer "what would you change in this JSON?" than "can you explain to me how your API works?"

I set the path to `/shipments`, leave the number of records at ten and click **Run spec**. In my case, seven of the ten packages had been delivered.

Now, if you run the same sync twice, how many emails should I get?

I would have said seven.

I've been using this shipping company for the last five years. I gave you access to my account ten minutes ago.

How far back are you planning on going?

I can figure out what to do with those seven emails while I wait for somebody to answer mine. I can even [close the connection](https://blog.ignaciobrasca.com/datathor/guides/Make-the-API-Fail.html) while your client is reading the response and see what happens when it tries again.

Anyways, let's say I finally get the token, make the first request and get the following.

```json
[]
```

How do I get them to deliver a package in the sandbox?
