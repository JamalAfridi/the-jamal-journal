import { getStore } from "@netlify/blobs";
import { acceptInvite, getUser, login, logout, refreshSession } from "@netlify/identity";
import { handleDrafts, json, readJSON, sameOrigin } from "../../writer-server/drafts.mjs";
import metadata from "../../_data/metadata.json" with { type: "json" };

export const config = { path: "/api/writer" };

async function publishToGithub(slug, source) {
  const endpoint = "https://api.github.com/repos/JamalAfridi/the-jamal-journal/contents/posts/" + slug + ".md";
  const headers = {
    Authorization: "Bearer " + process.env.JOURNAL_GITHUB_TOKEN,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json"
  };
  const url = new URL("/posts/" + slug + "/", metadata.url).href;
  const existing = await fetch(endpoint + "?ref=master", { headers, cache: "no-store" });
  if (existing.ok) {
    const file = await existing.json();
    return Buffer.from(file.content ?? "", "base64").toString() === source ? { url } : { collision: true };
  }
  if (existing.status !== 404) return {};

  const created = await fetch(endpoint, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      message: "Publish " + slug,
      branch: "master",
      content: Buffer.from(source).toString("base64")
    })
  });
  return created.status === 201 ? { url } : {};
}

export default async function writer(request) {
  const url = new URL(request.url);
  if (url.origin !== metadata.url || !process.env.JOURNAL_WRITER_USER_ID) {
    return json({ message: "Online drafts and publishing are awaiting setup." }, 503);
  }
  if (request.method !== "GET" && !sameOrigin(request)) {
    return json({ message: "Open the editor on the journal to make changes." }, 403);
  }

  const action = url.searchParams.get("action");
  const ownerId = process.env.JOURNAL_WRITER_USER_ID;
  if (request.method === "POST" && (action === "login" || action === "invite")) {
    const input = await readJSON(request);
    const credential = action === "invite" ? input?.token : input?.email;
    if (typeof credential !== "string" || typeof input.password !== "string") {
      return json({ message: "Enter your sign-in details." }, 400);
    }
    try {
      let email = credential;
      if (action === "invite") {
        const invited = await acceptInvite(credential, input.password);
        if (invited.id !== ownerId) return json({ message: "This account does not have access to the editor." }, 403);
        email = invited.email;
      }
      const user = await login(email, input.password);
      if (user.id === ownerId) return json({});
      await logout();
      return json({ message: "This account does not have access to the editor." }, 403);
    } catch {
      return json({ message: "Sign-in failed. Check your details and try again." }, 401);
    }
  }

  const refreshedToken = await refreshSession();
  let userId;
  if (refreshedToken) {
    const profile = await fetch(new URL("/.netlify/identity/user", metadata.url), {
      headers: { Authorization: "Bearer " + refreshedToken },
      cache: "no-store"
    });
    if (profile.ok) userId = (await profile.json()).id;
  } else {
    userId = (await getUser())?.id;
  }
  if (!userId) return json({ message: "Sign in to save drafts online and publish." }, 401);
  if (userId !== ownerId) return json({ message: "This account does not have access to the editor." }, 403);
  if (request.method === "POST" && action === "logout") {
    await logout();
    return json({});
  }
  if (request.method === "POST" && action === "publish" && !process.env.JOURNAL_GITHUB_TOKEN) {
    return json({ message: "Publishing is awaiting setup." }, 503);
  }

  return handleDrafts(request, {
    store: getStore({ name: "journal-drafts-" + userId, consistency: "strong" }),
    publish: publishToGithub
  });
}
