function cardsOf(p) { return p._ids.get('cards').innerHTML; }
// Node probes for the sidebar panel: discovery, escaping, send only on click.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const elements = new Map();
function makeEl(tag) {
  const el = {
    tag, children: [], attrs: {}, listeners: {}, value: "", textContent: "", innerHTML: "", style: {}, disabled: false, dataset: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); },
    closest() { return null; },
  };
  return el;
}
class HTMLElement {
  constructor() { this._ids = new Map(); this._events = []; }
  attachShadow() {
    const root = { innerHTML: "", getElementById: (id) => { if (!this._ids.has(id)) this._ids.set(id, makeEl(id)); return this._ids.get(id); } };
    this.shadowRoot = root;
  }
  dispatchEvent(ev) { this._events.push(ev); }
}
class CustomEvent { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } }
const context = { HTMLElement, CustomEvent, window: {}, console, Intl, customElements: { get: (k) => elements.get(k), define: (k, v) => elements.set(k, v) } };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../custom_components/freesmsxa/frontend/freesmsxa-panel.js"), "utf8"), context);
const Panel = elements.get("freesmsxa-panel");
assert(Panel, "panel element registered");

const payload = '"><img src=x onerror=alert(1)>';
function line(n, dev, alias, count) {
  return {
    entities: {
      [`sensor.line${n}_status`]: { platform: "freesmsxa", device_id: dev, translation_key: "sms_status" },
      [`sensor.line${n}_count`]: { platform: "freesmsxa", device_id: dev, translation_key: "sms_count" },
      [`notify.line${n}`]: { platform: "freesmsxa", device_id: dev, translation_key: "sms" },
      [`button.line${n}_test`]: { platform: "freesmsxa", device_id: dev, translation_key: "test_sms" },
      [`sensor.other`]: { platform: "other", device_id: "zzz" },
    },
    states: {
      [`sensor.line${n}_status`]: { state: "Last sent", attributes: { alias, sms_count: count, last_sent: "2026-12-28T10:00:00+01:00", sms_log: [{ time: "2026-12-28T10:00:00+01:00", status: "sent", length: 12 }, { time: "2026-12-27T10:00:00+01:00", status: "failed", error: "quota_exceeded" }] } },
      [`sensor.line${n}_count`]: { state: String(count), attributes: {} },
      [`notify.line${n}`]: { state: "unknown", attributes: {} },
      [`button.line${n}_test`]: { state: "unknown", attributes: {} },
      "sensor.other": { state: "1", attributes: { sms_log: [], sms_count: 3 } },
    },
  };
}
const a = line(1, "devA", "Destinataire 1", 12);
const b = line(2, "devB", payload, 4);
const calls = [];
const hass = {
  language: "fr",
  entities: { ...a.entities, ...b.entities, "update.free_mobile_sms_xa_update": { platform: "hacs" } },
  states: { ...a.states, ...b.states, "update.free_mobile_sms_xa_update": { state: "off", attributes: { friendly_name: "Free Mobile SMS XA Update" } }, "person.someone": { state: "home", attributes: {} } },
  devices: {},
  callService: async (...args) => { calls.push(args); },
};
const panel = new Panel();
panel.hass = hass;
const cards = panel._ids.get("cards").innerHTML;
assert(cards.includes("Destinataire 1"), "recipient name from alias");
assert(!cards.includes(payload), "alias escaped");
assert(cards.includes("&lt;img"), "escaped alias rendered");
assert.equal((cards.match(/<article/g) || []).length, 2, "two recipients, other platform ignored");
assert(cards.includes("notify.line1"), "notify entity shown");
assert(cards.includes('data-action="test"'), "test button shown");
assert(cards.includes("À jour"), "update entity shown");
assert(cards.includes("quota atteint (HTTP 402)"), "failed history error shown");
assert.equal(calls.length, 0, "rendering never sends");

// Select lists recipients + all
const select = panel._ids.get("recipient").innerHTML;
assert(select.includes("__all__") && select.includes("notify.line1") && select.includes("notify.line2"));

(async () => {
  // Empty message: no send
  await panel._send();
  assert.equal(calls.length, 0);
  panel._message = "Bonjour test";
  panel._recipient = "notify.line2";
  await panel._send();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "notify");
  assert.equal(calls[0][1], "send_message");
  assert.equal(JSON.stringify(calls[0][2].entity_id), JSON.stringify(["notify.line2"]));
  assert.equal(calls[0][2].message, "Bonjour test");
  panel._message = "Tous";
  panel._recipient = "__all__";
  await panel._send();
  assert.equal(JSON.stringify(calls[1][2].entity_id), JSON.stringify(["notify.line2", "notify.line1"]));
  // Without panel API data the test action is still visible, but cannot send.
  assert(cardsOf(panel).includes('data-action="test"'));
  assert.equal(calls.length, 2);

  // Fallback without registry: status sensors with sms_log
  const p2 = new Panel();
  p2.hass = { language: "en", states: a.states, callService: async () => {} };
  assert(p2._ids.get("cards").innerHTML.includes("Destinataire 1"), "fallback discovery");
  assert(p2._ids.get("cards").innerHTML.includes("SMS sent"), "english labels");

  // No recipients
  const p3 = new Panel();
  p3.hass = { language: "fr", states: {}, entities: {}, callService: async () => {} };
  assert(p3._ids.get("cards").innerHTML.includes("Aucune ligne"));

  // Profile avatars: linked person, custom name, fallbacks and broken images.
  {
    const base = line(1, "devProfile", "Destinataire 1", 3);
    const profile = { person_entity: "person.alex" };
    const h = {
      language: "fr",
      entities: base.entities,
      devices: {},
      states: {
        ...base.states,
        "sensor.line1_status": { state: "Idle", attributes: { ...base.states["sensor.line1_status"].attributes, ...profile } },
        "person.alex": { state: "home", attributes: { friendly_name: "Alex", entity_picture: "/local/alex.svg" } },
      },
      callService: async () => { throw new Error("must not send"); },
    };
    const p = new Panel();
    const render = () => { p.hass = { ...h }; return p._ids.get("cards").innerHTML; };
    let html = render();
    assert(html.includes('<span class="profile-name">Alex</span>'));
    assert(html.includes('<img src="/local/alex.svg"'));
    assert(p._ids.get("recipient").innerHTML.includes(">Alex<"));

    // The linked person's updates are reflected immediately.
    h.states = { ...h.states, "person.alex": { state: "home", attributes: { friendly_name: "Camille Martin", entity_picture: "/local/camille.svg" } } };
    html = render();
    assert(html.includes('<span class="profile-name">Camille Martin</span>'));
    assert(html.includes(">CM<"));

    // A broken image reveals the initials and is not requested again on rerender.
    let removed = false;
    const cardsEl = p._ids.get("cards");
    const img = { tagName: "IMG", dataset: { avatar: "/local/camille.svg" }, remove() { removed = true; } };
    for (const fn of cardsEl.listeners.error || []) fn({ target: img });
    assert(removed);
    p._render(true);
    html = cardsEl.innerHTML;
    assert(!html.includes("<img"));
    assert(html.includes(">CM<"));

    // Custom name wins while retaining the linked person's picture.
    h.states = {
      ...h.states,
      "sensor.line1_status": { state: "Idle", attributes: { ...base.states["sensor.line1_status"].attributes, person_entity: "person.alex", display_name: "Sam " + payload } },
    };
    html = render();
    assert(html.includes('<span class="profile-name">Sam '));
    assert(!html.includes(payload));

    // Unavailable status: use the profile mirrored by another entity of the same line.
    h.states = {
      ...h.states,
      "sensor.line1_status": { state: "unavailable", attributes: {} },
      "notify.line1": { state: "unknown", attributes: { display_name: "Sam" } },
    };
    html = render();
    assert(html.includes('<span class="profile-name">Sam</span>'));

    // Missing linked person falls back to the line name and colored initials.
    h.states = {
      ...base.states,
      "sensor.line1_status": { state: "Idle", attributes: { ...base.states["sensor.line1_status"].attributes, person_entity: "person.missing" } },
    };
    html = render();
    assert(html.includes('<span class="profile-name">Destinataire 1</span>'));
    assert(html.includes(">D1<"));
    assert(/background-color: hsl\(\d+, 48%, 38%\)/.test(html));
    assert(!html.includes("<img"));

    // No linked person: device name fallback when there is no alias.
    h.states = { ...base.states, "sensor.line1_status": { state: "Idle", attributes: { sms_count: 0, sms_log: [] } } };
    h.devices = { devProfile: { name: "Ligne démo" } };
    html = render();
    assert(html.includes('<span class="profile-name">Ligne démo</span>'));
    assert(html.includes(">LD<"));

    // Unsafe image URLs are ignored.
    h.states = {
      ...h.states,
      "sensor.line1_status": { state: "Idle", attributes: { ...base.states["sensor.line1_status"].attributes, person_entity: "person.alex" } },
      "person.alex": { state: "home", attributes: { friendly_name: "Alex", entity_picture: "javascript:alert(1)" } },
    };
    html = render();
    assert(!html.includes("<img"));
    assert(html.includes(">A<"));
  }

  // Test SMS without a button entity, history controls, presets and summary.
  {
    const one = line(1, "devOne", "Alex", 8);
    const two = line(2, "devTwo", "Camille", 2);
    delete one.entities["button.line1_test"];
    delete one.states["button.line1_test"];
    const logs = [];
    for (let i = 0; i < 55; i++) {
      logs.push({ time: "2026-12-28T10:00:00+01:00", status: i % 5 === 0 ? "failed" : "sent", length: 10, error: i % 5 === 0 ? "quota_exceeded" : undefined });
    }
    one.states["sensor.line1_status"] = { state: "Idle", attributes: { alias: "Alex", sms_count: 8, sms_today: 3, sms_log: logs } };
    two.states["sensor.line2_status"] = { state: "unavailable", attributes: {} };
    const server = [
      { entry_id: "entry-one", device_ids: ["devOne"], entity_ids: Object.keys(one.entities), can_send_test: true,
        test_message: "Configured " + payload, quick_messages: ["Hello", payload] },
      { entry_id: "entry-two", device_ids: ["devTwo"], entity_ids: Object.keys(two.entities), can_send_test: true,
        test_message: "Second test", quick_messages: ["Call me"], status: "Error", sms_today: 2,
        sms_log: [{ time: "2026-12-28T10:00:00+01:00", status: "failed", error: "connection_error" }] },
    ];
    const ws = [];
    const services = [];
    let failTest = false;
    const h = {
      language: "fr",
      entities: { ...one.entities, ...two.entities },
      states: { ...one.states, ...two.states },
      devices: {},
      callService: async (...args) => { services.push(args); },
      callWS: async (msg) => {
        ws.push(msg);
        if (msg.type === "freesmsxa/panel_data") return { lines: server };
        if (failTest) throw new Error("Demo failure");
        return { sent: true };
      },
    };
    const p = new Panel();
    p.hass = h;
    await new Promise((resolve) => setImmediate(resolve));
    const cards = () => p._ids.get("cards").innerHTML;
    const article = (key) => cards().split("<article").find((part) => part.includes('data-recipient="' + key + '">')) || "";
    const click = (id, dataset) => {
      const target = { dataset, disabled: false, closest() { return this; } };
      for (const fn of p._ids.get(id).listeners.click || []) fn({ target });
    };
    const count = (html, re) => (html.match(re) || []).length;
    const sentTests = () => ws.filter((m) => m.type === "freesmsxa/send_test");

    assert.equal(count(cards(), /data-action="test"/g), 2, "test action exists even without button entities");

    // Summary: today = 3 + 2; first 50 entries contain 10 failures, plus one on the unavailable line.
    assert.deepEqual(
      [...p._ids.get("summary").innerHTML.matchAll(/class="tile-value">(\d+)</g)].map((m) => m[1]),
      ["5", "11", "1"]
    );
    assert(p._ids.get("summary").innerHTML.includes("SMS envoyés aujourd"));

    assert.equal(count(article("devOne"), /<li>/g), 4);
    assert(article("devOne").includes("Voir plus"));
    click("cards", { action: "history-toggle", recipient: "devOne" });
    assert.equal(count(article("devOne"), /<li>/g), 50);
    assert(article("devOne").includes("Voir moins"));
    assert.equal(count(article("devTwo"), /<li>/g), 1, "history controls are independent per card");
    p.hass = { ...h };
    assert.equal(count(article("devOne"), /<li>/g), 50, "expanded state survives updates");

    click("cards", { action: "history-filter", recipient: "devOne", filter: "failed" });
    assert.equal(count(article("devOne"), /<li>/g), 4);
    assert(!article("devOne").includes("Envoyé ·"));
    click("cards", { action: "history-toggle", recipient: "devOne" });
    assert.equal(count(article("devOne"), /<li>/g), 10);
    click("cards", { action: "history-filter", recipient: "devOne", filter: "sent" });
    assert(article("devOne").includes("Envoyé ·"));
    assert(!article("devOne").includes("Échec ·"));
    click("cards", { action: "history-filter", recipient: "devTwo", filter: "sent" });
    assert(article("devTwo").includes("Aucun SMS ne correspond"));
    click("cards", { action: "history-filter", recipient: "devOne", filter: "all" });
    assert.equal(count(article("devOne"), /<li>/g), 4);

    // Presets depend on the selected recipient and only fill the form.
    const select = p._ids.get("recipient");
    select.value = "notify.line1";
    for (const fn of select.listeners.change) fn({ target: select });
    assert.equal(count(p._ids.get("quick").innerHTML, /data-quick=/g), 2);
    assert(!p._ids.get("quick").innerHTML.includes(payload));
    click("quick", { quick: "0" });
    assert.equal(p._ids.get("message").value, "Hello");
    assert.equal(p._message, "Hello");
    assert.equal(p._ids.get("counter").textContent, "5 / 1000");
    select.value = "notify.line2";
    for (const fn of select.listeners.change) fn({ target: select });
    assert(p._ids.get("quick").innerHTML.includes("Call me"));
    assert(!p._ids.get("quick").innerHTML.includes("Hello"));
    assert.equal(services.length, 0);
    assert.equal(sentTests().length, 0);

    // Test requires confirmation; cancel sends nothing.
    click("cards", { action: "test", recipient: "devOne" });
    assert(article("devOne").includes('data-action="test-confirm"'));
    assert(!article("devOne").includes(payload), "confirmation escapes the test message");
    assert.equal(sentTests().length, 0);
    click("cards", { action: "test-cancel", recipient: "devOne" });
    assert(!article("devOne").includes('data-action="test-confirm"'));
    await p._confirmTestSend("devOne");
    assert.equal(sentTests().length, 0);

    click("cards", { action: "test", recipient: "devOne" });
    const pending = p._confirmTestSend("devOne");
    await p._confirmTestSend("devOne");
    await pending;
    assert.equal(sentTests().length, 1);
    assert.equal(sentTests()[0].config_entry_id, "entry-one");
    assert.equal(sentTests()[0].confirmed, true);
    assert.equal(sentTests()[0].message, "Configured " + payload);
    assert(article("devOne").includes("SMS de test demandé."));

    failTest = true;
    click("cards", { action: "test", recipient: "devTwo" });
    await p._confirmTestSend("devTwo");
    assert(article("devTwo").includes("Demo failure"));

    server[0].can_send_test = false;
    await p._refreshData(true);
    assert(/data-action="test" data-recipient="devOne" disabled/.test(article("devOne")));

    // A line whose entities are all disabled is still shown.
    server.push({ entry_id: "entry-three", device_ids: ["devThree"], entity_ids: [], device_name: "Sam",
      can_send_test: true, test_message: "Test", quick_messages: [], status: "Idle", sms_today: 0, sms_log: [] });
    await p._refreshData(true);
    assert(article("devThree").includes("Sam"));
    assert(article("devThree").includes('data-action="test"'));

    p.hass = { ...h, language: "en" };
    assert(cards().includes("Show more"));
    assert(p._ids.get("summary").innerHTML.includes("SMS sent today"));
    assert.equal(services.length, 0);
  }
  console.log("panel probes passed");
})().catch((e) => { console.error(e); process.exit(1); });
