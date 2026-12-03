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

## Preview the writing page

Run `npm run preview:writer` and open the local writing link.
The preview saves drafts for the life of the running preview and publishes to an isolated Eleventy build.

## Enable the live writing page

Enable invite-only Netlify Identity and invite the journal owner.
Use the default Netlify invitation email. The journal sends the invitation link to the writing page.
Set `JOURNAL_WRITER_USER_ID` to the invited Identity user's ID.
Set `JOURNAL_GITHUB_TOKEN` to a fine-grained GitHub token for this repository with Contents read and write access.
Set both variables for the production Functions environment in Netlify.
Open `/write/` on the journal to sign in and publish.
