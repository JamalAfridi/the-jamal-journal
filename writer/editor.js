const el = id => document.getElementById(id);
const title = el("post-title");
const body = el("post-body");
const status = el("save-status");
const deleteButton = el("delete-draft");
const publishButton = el("publish");
const accountButton = el("account");
const deleteDialog = el("delete-dialog");
const publishDialog = el("publish-dialog");
const accountDialog = el("account-dialog");
const previewButton = el("toggle-preview");
const renderedPost = el("rendered-post");
const postLink = el("post-link");
const backupKey = "journal-draft-recovery";
const markdown = window.markdownit({ breaks: true, linkify: true });
const drafts = new Map();

let active;
let online = false;
let localPreview = false;
let reading = false;
let publishing = false;
let deleting = false;
let inviteToken = new URLSearchParams(location.hash.slice(1)).get("invite_token");

function statusFor(draft, message) {
  draft.message = message;
  if (draft === active) status.textContent = message;
}

function recover() {
  try {
    for (const draft of JSON.parse(localStorage.getItem(backupKey) ?? "[]")) {
      drafts.set(draft.id, { ...draft, dirty: true, message: "Saved on this device" });
    }
  } catch {
    status.textContent = "Draft recovery is unavailable in this browser.";
  }
}

function saveRecovery() {
  const unsaved = [...drafts.values()].filter(draft => draft.dirty);
  try {
    localStorage.setItem(backupKey, JSON.stringify(unsaved.map(({ id, title, body, revision, updatedAt }) =>
      ({ id, title, body, revision, updatedAt }))));
    return true;
  } catch {
    return false;
  }
}

async function request(action, { method = "GET", id, data } = {}) {
  const url = new URL("/api/writer", location.origin);
  if (action) url.searchParams.set("action", action);
  if (id) url.searchParams.set("id", id);
  const response = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(15000),
    cache: "no-store"
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.message || "The journal could not be reached. Try again."), {
    ...result,
    status: response.status
  });
  return result;
}

function draftLabel(draft) {
  return (draft.title.trim() || draft.body.trim().split("\n")[0] || "Untitled draft").slice(0, 80);
}

function drawDrafts() {
  const list = el("draft-list");
  const ordered = [...drafts.values()].filter(draft => !draft.publication?.url)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  list.replaceChildren(...ordered.map(draft => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = draftLabel(draft);
    if (draft === active) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => showDraft(draft));
    item.append(button);
    return item;
  }));
}

function drawControls() {
  const busy = publishing || deleting;
  el("writer-workspace").hidden = !online;
  el("writer-access").hidden = online;
  title.readOnly = body.readOnly = busy || Boolean(active.publication);
  deleteButton.hidden = Boolean(active.publication) || !drafts.has(active.id);
  deleteButton.disabled = busy;
  publishButton.disabled = busy || Boolean(active.publication?.url);
  publishButton.textContent = active.publication && !active.publication.url ? "Retry publish" : "Publish";
  postLink.hidden = !active.publication?.url || (!localPreview && !active.live);
  if (!postLink.hidden) postLink.href = active.publication.url;
  accountButton.hidden = !online || localPreview;
  accountButton.disabled = deleting;
  accountButton.textContent = "Sign out";
  el("preview-label").hidden = !localPreview;
}

function showSignIn(message, available = true) {
  el("access-status").textContent = message;
  el("open-login").hidden = !available;
}

function showDraft(draft) {
  if (publishing || deleting) return;
  if (active && active !== draft) void sync(active);
  active = draft;
  sessionStorage.setItem("journal-open-draft", draft.id);
  title.value = draft.title;
  body.value = draft.body;
  status.textContent = draft.message ?? (draft.publication?.url ? "Submitted for publication" :
    draft.publication ? "Publication pending" : draft.revision ? "Saved" : "");
  drawControls();
  drawDrafts();
  showPreview(false);
  if (active.publication?.url) void checkPublication(active);
  else if (!active.publication) body.focus({ preventScroll: true });
}

function newDraft() {
  showDraft({ id: crypto.randomUUID(), title: "", body: "", revision: null, updatedAt: new Date().toISOString() });
}

function showPreview(next) {
  reading = next;
  previewButton.textContent = reading ? "Write" : "Preview";
  previewButton.setAttribute("aria-pressed", String(reading));
  renderedPost.hidden = !reading;
  title.hidden = body.hidden = reading;
  if (reading) {
    const heading = document.createElement("h1");
    heading.textContent = active.title.trim() || "Untitled draft";
    // Markdown-it runs with raw HTML disabled.
    renderedPost.innerHTML = markdown.render(active.body);
    renderedPost.prepend(heading);
  }
}

async function sync(draft) {
  if (!draft.dirty) return true;
  if (!online || (deleting && draft === active)) return false;
  clearTimeout(draft.timer);

  if (draft.saving) {
    const saved = await draft.saving;
    return saved && (!draft.dirty || await sync(draft));
  }

  const snapshot = { title: draft.title, body: draft.body, revision: draft.revision };
  statusFor(draft, "Saving…");
  draft.saving = request(null, { method: "PUT", id: draft.id, data: snapshot }).then(result => {
    draft.revision = result.revision;
    draft.dirty = draft.title !== snapshot.title || draft.body !== snapshot.body;
    statusFor(draft, localPreview ? "Saved in preview" : "Saved");
    saveRecovery();
    return true;
  }).catch(error => {
    if (error.status === 401) {
      online = false;
      showSignIn("Sign in again to open the editor.");
      drawControls();
    }
    statusFor(draft, error.status === 409 ? error.message :
      saveRecovery() ? "Saved on this device. Online save paused." : "Draft could not be saved. Leave this tab open and try again.");
    return false;
  });
  const saved = await draft.saving;
  draft.saving = null;
  return saved && (!draft.dirty || await sync(draft));
}

function onEdit() {
  active.title = title.value;
  active.body = body.value;
  active.updatedAt = new Date().toISOString();
  active.dirty = true;
  drafts.set(active.id, active);
  deleteButton.hidden = false;
  const saved = saveRecovery();
  statusFor(active, online ? "Saving…" : saved ? "Saved on this device" : "Draft could not be saved on this device.");
  drawDrafts();
  clearTimeout(active.timer);
  const draft = active;
  if (online) draft.timer = setTimeout(() => void sync(draft), 450);
}

async function connect(preferredId) {
  try {
    const result = await request();
    online = true;
    localPreview = result.preview;
    for (const draft of result.drafts) {
      if (!drafts.get(draft.id)?.dirty) drafts.set(draft.id, draft);
    }
    const selected = drafts.get(active.id) ?? drafts.get(preferredId);
    showDraft(selected ?? active);
    for (const draft of drafts.values()) {
      if (draft.dirty) void sync(draft);
    }
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      online = false;
      showSignIn(error.status === 401 ? "Sign in to open your drafts." : error.message);
    } else if (!online) {
      showSignIn(error.message, false);
    } else {
      statusFor(active, "Online drafts are unavailable.");
    }
  }
  drawControls();
  drawDrafts();
}

async function checkPublication(draft) {
  statusFor(draft, localPreview ? "Published in preview" : "Sent to Netlify");
  if (localPreview) return;
  for (let attempt = 0; attempt < 12 && active === draft; attempt++) {
    const response = await fetch(draft.publication.url, { method: "HEAD", cache: "no-store" }).catch(() => null);
    if (response?.ok) {
      draft.live = true;
      statusFor(draft, "Published");
      if (draft === active) drawControls();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}

async function publishDraft() {
  const draft = active;
  publishing = true;
  drawControls();
  try {
    if (!draft.publication && !await sync(draft)) return;
    statusFor(draft, "Publishing…");
    const published = await request("publish", { method: "POST", id: draft.id, data: { revision: draft.revision } });
    Object.assign(draft, published);
    drawDrafts();
    void checkPublication(draft);
  } catch (error) {
    if (error.pending || !error.status) draft.publication = {};
    if (error.revision) {
      draft.revision = error.revision;
      delete draft.publication;
    }
    if (error.status === 401) {
      online = false;
      showSignIn("Sign in again to open the editor.");
    }
    statusFor(draft, error.message);
  } finally {
    publishing = false;
    drawControls();
  }
}

async function deleteDraft() {
  const draft = active;
  deleting = true;
  clearTimeout(draft.timer);
  drawControls();
  try {
    await draft.saving;
    statusFor(draft, "Deleting…");
    await request(null, { method: "DELETE", id: draft.id, data: { revision: draft.revision } });
    draft.dirty = false;
    drafts.delete(draft.id);
    saveRecovery();
  } catch (error) {
    if (error.status === 401) {
      online = false;
      showSignIn("Sign in again to open the editor.");
    }
    statusFor(draft, error.message);
    return;
  } finally {
    deleting = false;
    drawControls();
  }

  newDraft();
  statusFor(active, "Draft deleted");
}

function openSignIn() {
  el("account-heading").textContent = inviteToken ? "Set your password" : "Sign in";
  el("login-submit").textContent = inviteToken ? "Accept invitation" : "Sign in";
  el("email-label").hidden = el("writer-email").hidden = Boolean(inviteToken);
  el("writer-email").required = !inviteToken;
  el("writer-password").autocomplete = inviteToken ? "new-password" : "current-password";
  el("account-status").textContent = "";
  if (!accountDialog.open) accountDialog.showModal();
}

el("sign-in-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = el("login-submit");
  button.disabled = true;
  el("account-status").textContent = "";
  try {
    const password = el("writer-password").value;
    await request(inviteToken ? "invite" : "login", {
      method: "POST",
      data: inviteToken ? { token: inviteToken, password } : { email: el("writer-email").value, password }
    });
    inviteToken = null;
    el("sign-in-form").reset();
    accountDialog.close();
    await connect();
  } catch (error) {
    el("account-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

accountButton.addEventListener("click", async () => {
  const saved = await Promise.all([...drafts.values()].map(sync));
  if (saved.includes(false)) return;
  try {
    await request("logout", { method: "POST" });
    online = false;
    drafts.clear();
    showSignIn("Sign in to open your drafts.");
    newDraft();
  } catch (error) {
    statusFor(active, error.message);
  }
});

el("open-login").addEventListener("click", openSignIn);
el("cancel-login").addEventListener("click", () => accountDialog.close());
el("new-draft").addEventListener("click", newDraft);
title.addEventListener("input", onEdit);
body.addEventListener("input", onEdit);
previewButton.addEventListener("click", () => showPreview(!reading));
deleteButton.addEventListener("click", () => {
  el("delete-title").textContent = active.title.trim() || draftLabel(active);
  deleteDialog.returnValue = "";
  deleteDialog.showModal();
});
deleteDialog.addEventListener("close", () => {
  if (deleteDialog.returnValue === "delete") void deleteDraft();
});
publishButton.addEventListener("click", () => {
  if (!active.title.trim() || !active.body.trim()) {
    showPreview(false);
    statusFor(active, "Add a title and some text before publishing.");
    (active.title.trim() ? body : title).focus();
  } else if (!online) {
    openSignIn();
  } else if (active.publication) {
    void publishDraft();
  } else {
    el("publish-title").textContent = active.title.trim();
    el("confirm-publish").textContent = localPreview ? "Publish to preview" : "Publish post";
    publishDialog.returnValue = "";
    publishDialog.showModal();
  }
});
publishDialog.addEventListener("close", () => {
  if (publishDialog.returnValue === "publish") void publishDraft();
});
window.addEventListener("online", () => void connect());

recover();
const remembered = sessionStorage.getItem("journal-open-draft");
if (drafts.has(remembered)) showDraft(drafts.get(remembered));
else newDraft();
void connect(remembered);
if (inviteToken) {
  history.replaceState(null, "", location.pathname);
  openSignIn();
}
