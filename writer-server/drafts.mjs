import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt();
const draftIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function readJSON(request) {
  return request.json().catch(() => null);
}

export function sameOrigin(request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function postFile(draft) {
  const description = markdown.parse(draft.body, {})
    .find(token => token.type === "inline" && token.content.trim())
    ?.children.filter(token => token.type === "text" || token.type === "code_inline")
    .map(token => token.content).join("").trim().slice(0, 160) || "";
  return [
    "---",
    "title: " + JSON.stringify(draft.title.trim()),
    "description: " + JSON.stringify(description),
    "date: " + draft.publication.date,
    "templateEngineOverride: md",
    "---",
    "",
    draft.body.trim(),
    ""
  ].join("\n");
}

function asDraft(entry) {
  return { ...entry.data, revision: entry.etag };
}

export async function handleDrafts(request, { store, publish, preview = false }) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const action = url.searchParams.get("action");

  if (request.method === "GET" && !id) {
    const { blobs } = await store.list();
    const entries = await Promise.all(blobs.map(({ key }) => store.getWithMetadata(key, { type: "json" })));
    const drafts = entries.filter(entry => entry && !entry.data.deleted).map(asDraft)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return json({ drafts, preview });
  }

  if (!sameOrigin(request)) return json({ message: "Open the editor on the journal to make changes." }, 403);
  if (!draftIdPattern.test(id ?? "")) return json({ message: "Choose a draft first." }, 400);

  if (request.method === "DELETE") {
    const input = await readJSON(request);
    if (input?.revision !== null && typeof input?.revision !== "string") {
      return json({ message: "Open the draft again before deleting it." }, 400);
    }

    const entry = await store.getWithMetadata(id, { type: "json" });
    if (entry?.data.deleted) return json({});
    if (entry?.data.publication) return json({ message: "This draft is already in publication." }, 409);

    const changed = () => json({ message: "This draft changed in another tab. Delete it from the tab with the latest version." }, 409);
    if (entry && input.revision !== entry.etag) return changed();
    const condition = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
    // Replace the content atomically so an older save or publish cannot restore it.
    const removed = await store.setJSON(id, { deleted: true }, condition);
    return removed.modified ? json({}) : changed();
  }

  if (request.method === "PUT") {
    const input = await readJSON(request);
    if (typeof input?.title !== "string" || typeof input.body !== "string" ||
        (input.revision !== null && typeof input.revision !== "string") ||
        input.title.length > 240 || input.body.length > 250000) {
      return json({ message: "Check the draft length and try again." }, 400);
    }

    const entry = await store.getWithMetadata(id, { type: "json" });
    if (entry?.data.deleted) return json({ message: "This draft was deleted. Your edits are still in this browser." }, 409);
    if (entry?.data.publication) return json({ message: "This draft is already in publication." }, 409);

    const data = { id, title: input.title, body: input.body, updatedAt: new Date().toISOString() };
    const condition = input.revision === null ? { onlyIfNew: true } : { onlyIfMatch: input.revision };
    const saved = await store.setJSON(id, data, condition);
    if (!saved.modified) return json({ message: "This draft changed elsewhere. Your edits are still in this browser." }, 409);
    return json({ ...data, revision: saved.etag });
  }

  if (request.method !== "POST" || action !== "publish") return json({ message: "Unknown editor action." }, 405);

  const entry = await store.getWithMetadata(id, { type: "json" });
  if (!entry || entry.data.deleted) return json({ message: "Save the draft before publishing." }, 404);

  const draft = entry.data;
  if (draft.publication?.url) return json(asDraft(entry));
  if (!draft.title.trim() || !draft.body.trim()) return json({ message: "Add a title and some text before publishing." }, 400);

  let revision = entry.etag;
  if (!draft.publication) {
    const input = await readJSON(request);
    if (input?.revision !== revision) return json({ message: "Save the latest edits before publishing." }, 409);

    const slug = draft.title.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").slice(0, 90).replace(/^-+|-+$/g, "") || "post-" + id.slice(0, 8);
    draft.publication = { slug, date: dateFormat.format(new Date()) };
    const reserved = await store.setJSON(id, draft, { onlyIfMatch: revision });
    if (!reserved.modified) return json({ message: "The draft changed. Open it again before publishing." }, 409);
    revision = reserved.etag;
  }

  const outcome = await publish(draft.publication.slug, postFile(draft));
  if (outcome.collision) {
    delete draft.publication;
    const released = await store.setJSON(id, draft, { onlyIfMatch: revision });
    return json({ message: "That post address is already in use. Change the title and try again.", revision: released.etag }, 409);
  }
  if (!outcome.url) return json({ message: "Publishing is pending. Try again to check the same post.", pending: true }, 503);

  draft.publication.url = outcome.url;
  const saved = await store.setJSON(id, draft, { onlyIfMatch: revision });
  if (saved.modified) return json({ ...draft, revision: saved.etag });
  const current = await store.getWithMetadata(id, { type: "json" });
  return json(asDraft(current));
}
