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
  await panel._pressTest("button.line1_test");
  assert.equal(calls[2][0], "button");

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
  console.log("panel probes passed");
})().catch((e) => { console.error(e); process.exit(1); });
