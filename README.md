# The Jamal Journal

[Read the journal](https://the-jamal-journal.netlify.app/).

## Preview the site

Use the Node.js version in `.nvmrc`.

```sh
nvm install
npm ci
npm start
```

Open the local address that Eleventy prints.
Use `npm run build` to generate the static site in `_site/`.

## Write a post

Create a Markdown file in `posts/`.
Use a descriptive filename because Eleventy uses it in the post URL.
Add a title, a date and a short description at the top of the file.
Add tags to include the post in the relevant tag pages.

```markdown
---
title: Your post title
date: YYYY-MM-DD
description: A short summary for the archive.
tags:
  - Your topic
---

Write the post here.
```

Keep the filename of a published post to preserve its URL.
