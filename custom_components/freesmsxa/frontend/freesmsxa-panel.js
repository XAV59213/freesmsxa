/**
 * Panneau latéral « Free Mobile SMS » pour Home Assistant (Free Mobile SMS XA).
 *
 * - Zéro dépendance externe, servi par l'intégration.
 * - Détecte seul les lignes/destinataires configurés : entités dont la plateforme
 *   est « freesmsxa » dans le registre d'entités du frontend, regroupées par appareil.
 *   Aucun nom, aucune entité person ni entity_id en dur.
 * - Un SMS n'est envoyé que sur un clic explicite (bouton Envoyer ou bouton Test SMS).
 * - Thèmes clair et sombre (variables CSS Home Assistant), responsive PC / mobile.
 */
(() => {
  "use strict";

  const DOMAIN = "freesmsxa";
  const PANEL_TAG = "freesmsxa-panel";
  const MAX_LENGTH = 1000;
  const HISTORY_LIMIT = 4;
  const HISTORY_MAX = 50;

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const I18N = {
    fr: {
      title: "Free Mobile SMS",
      menu: "Menu",
      recipients: "Destinataires",
      none: "Aucune ligne Free Mobile SMS XA configurée.",
      noneHint: "Ajoute une ligne dans Paramètres → Appareils et services → Free Mobile SMS XA.",
      status: "État",
      count: "SMS envoyés",
      today: "Aujourd'hui",
      lastSend: "Dernier envoi",
      never: "Jamais",
      notify: "Entité notify",
      test: "Test SMS",
      testDisabled: "Bouton Test SMS désactivé",
      testSent: "SMS de test demandé.",
      update: "Mise à jour",
      updateAvailable: "Mise à jour disponible",
      upToDate: "À jour",
      history: "Historique des derniers SMS",
      historyEmpty: "Aucun SMS envoyé.",
      sent: "Envoyé",
      failed: "Échec",
      chars: "car.",
      unavailable: "Indisponible",
      unknown: "Inconnu",
      sendTitle: "Envoyer un message",
      recipient: "Destinataire",
      all: "Tous les destinataires",
      message: "Message",
      placeholder: "Saisis ton message…",
      send: "Envoyer",
      sending: "Envoi…",
      empty: "Saisis un message avant d'envoyer.",
      noNotify: "Aucune entité notify disponible pour ce destinataire.",
      ok: "SMS envoyé.",
      okAll: "SMS envoyé à tous les destinataires.",
      error: "Échec de l'envoi :",
      historyFilteredEmpty: "Aucun SMS ne correspond à ce filtre.",
      filterAll: "Tous",
      filterSent: "Envoyés",
      filterFailed: "Échecs",
      filterHistory: "Filtrer l'historique",
      more: "Voir plus",
      less: "Voir moins",
      summary: "Résumé",
      summaryToday: "SMS envoyés aujourd'hui",
      summaryFailed: "Échecs dans l'historique récent",
      summaryErrors: "Lignes en erreur ou quota atteint",
      quick: "Messages rapides",
      quickEmpty: "Ajoute tes messages rapides dans les options de la ligne.",
      confirm: "Confirmer l'envoi",
      cancel: "Annuler",
      confirmTest: "Envoyer ce SMS de test à",
      testDenied: "Tu n'as pas l'autorisation d'envoyer un SMS de test à cette ligne.",
      testLoading: "Chargement…",
      states: { Idle: "En attente", "Last sent": "Dernier envoi réussi", Quota: "Quota atteint", Error: "Erreur" },
      errors: {
        invalid_auth: "identifiants refusés (HTTP 403)",
        invalid_message: "message refusé (HTTP 400)",
        empty_message: "message vide",
        message_too_long: "message trop long",
        quota_exceeded: "quota atteint (HTTP 402)",
        server_error: "erreur serveur (HTTP 500)",
        api_error: "erreur API",
        connection_error: "connexion impossible",
      },
    },
    en: {
      title: "Free Mobile SMS",
      menu: "Menu",
      recipients: "Recipients",
      none: "No Free Mobile SMS XA line configured.",
      noneHint: "Add a line in Settings → Devices & services → Free Mobile SMS XA.",
      status: "Status",
      count: "SMS sent",
      today: "Today",
      lastSend: "Last send",
      never: "Never",
      notify: "Notify entity",
      test: "Test SMS",
      testDisabled: "Test SMS button disabled",
      testSent: "Test SMS requested.",
      update: "Update",
      updateAvailable: "Update available",
      upToDate: "Up to date",
      history: "Recent SMS history",
      historyEmpty: "No SMS sent yet.",
      sent: "Sent",
      failed: "Failed",
      chars: "chars",
      unavailable: "Unavailable",
      unknown: "Unknown",
      sendTitle: "Send a message",
      recipient: "Recipient",
      all: "All recipients",
      message: "Message",
      placeholder: "Type your message…",
      send: "Send",
      sending: "Sending…",
      empty: "Enter a message before sending.",
      noNotify: "No notify entity available for this recipient.",
      ok: "SMS sent.",
      okAll: "SMS sent to all recipients.",
      error: "Send failed:",
      historyFilteredEmpty: "No SMS matches this filter.",
      filterAll: "All",
      filterSent: "Sent",
      filterFailed: "Failed",
      filterHistory: "Filter history",
      more: "Show more",
      less: "Show less",
      summary: "Summary",
      summaryToday: "SMS sent today",
      summaryFailed: "Failures in recent history",
      summaryErrors: "Lines with an error or quota reached",
      quick: "Quick messages",
      quickEmpty: "Add quick messages in the line's options.",
      confirm: "Confirm sending",
      cancel: "Cancel",
      confirmTest: "Send this test SMS to",
      testDenied: "You do not have permission to send a test SMS to this line.",
      testLoading: "Loading…",
      states: { Idle: "Idle", "Last sent": "Last sent", Quota: "Quota reached", Error: "Error" },
      errors: {
        invalid_auth: "credentials rejected (HTTP 403)",
        invalid_message: "message rejected (HTTP 400)",
        empty_message: "empty message",
        message_too_long: "message too long",
        quota_exceeded: "quota reached (HTTP 402)",
        server_error: "server error (HTTP 500)",
        api_error: "API error",
        connection_error: "connection failed",
      },
    },
  };

  const domainOf = (entityId) => String(entityId).split(".", 1)[0];

  /** Registry entries that belong to this integration, keyed by entity_id. */
  function integrationEntries(hass) {
    const registry = (hass && hass.entities) || {};
    const out = [];
    for (const [entityId, meta] of Object.entries(registry)) {
      if (meta && meta.platform === DOMAIN) out.push([entityId, meta]);
    }
    return out;
  }

  function friendlyName(hass, entityId) {
    const state = hass && hass.states ? hass.states[entityId] : undefined;
    const attrs = (state && state.attributes) || {};
    return attrs.friendly_name || entityId;
  }

  function deviceName(hass, deviceId) {
    const device = deviceId && hass && hass.devices ? hass.devices[deviceId] : undefined;
    return device ? device.name_by_user || device.name || "" : "";
  }

  /**
   * One recipient per device of the integration (each configured line is one device).
   * Falls back to status sensors exposing sms_log when the registry is not loaded.
   */
  function discoverRecipients(hass, lines = []) {
    const serverLines = Array.isArray(lines) ? lines : [];
    if (!hass) return [];
    const states = hass.states || {};
    const groups = new Map();
    for (const [entityId, meta] of integrationEntries(hass)) {
      const key = meta.device_id || `entity:${entityId}`;
      if (!groups.has(key)) groups.set(key, { key, deviceId: meta.device_id || null, items: [] });
      groups.get(key).items.push({ entityId, meta });
    }
    if (!groups.size) {
      for (const [entityId, state] of Object.entries(states)) {
        const attrs = (state && state.attributes) || {};
        if (domainOf(entityId) === "sensor" && Array.isArray(attrs.sms_log) && "sms_count" in attrs) {
          groups.set(entityId, {
            key: entityId,
            deviceId: null,
            items: [{ entityId, meta: { translation_key: "sms_status" } }],
          });
        }
      }
    }

    // Include configured lines even if all their entities are disabled.
    for (const line of serverLines) {
      const matched = [...groups.values()].some((g) => matchLine(g, line));
      if (!matched) {
        const key = (line.device_ids && line.device_ids[0]) || "entry:" + line.entry_id;
        groups.set(key, { key, deviceId: (line.device_ids && line.device_ids[0]) || null, items: [], line });
      }
    }

    const recipients = [];
    for (const group of groups.values()) {
      const byDomain = (domain) => group.items.filter((i) => domainOf(i.entityId) === domain).map((i) => i.entityId);
      const sensors = group.items.filter((i) => domainOf(i.entityId) === "sensor");
      const withLog = sensors.find((i) => Array.isArray(((states[i.entityId] || {}).attributes || {}).sms_log));
      const byKey = (key) => (sensors.find((i) => i.meta.translation_key === key) || {}).entityId;
      const status = (withLog && withLog.entityId) || byKey("sms_status") || null;
      const notify = byDomain("notify")[0] || null;
      const button = byDomain("button")[0] || null;
      const line = group.line || serverLines.find((l) => matchLine(group, l)) || null;
      if (!status && !notify && !button && !line) continue;
      const statusState = status ? states[status] : undefined;
      const attrs = (statusState && statusState.attributes) || {};
      const text = (value) => (typeof value === "string" ? value.trim() : "");
      // The status sensor loses its attributes while unavailable; the other
      // entities of the same line mirror the profile settings.
      const profileId = [status, byKey("sms_count"), byKey("sms_today"), notify]
        .concat(group.items.map((i) => i.entityId))
        .find((id) => {
          const a = id && states[id] && states[id].attributes;
          return a && states[id].state !== "unavailable" && ("person_entity" in a || "display_name" in a);
        });
      const profile = profileId ? states[profileId].attributes : {};
      const linked = text(profile.person_entity);
      const personEntity = linked.startsWith("person.") ? linked : null;
      const personState = personEntity ? states[personEntity] : undefined;
      const personAttrs = (personState && personState.attributes) || {};
      const personAvailable = personState && personState.state !== "unavailable";
      const name =
        text(profile.display_name) ||
        (personAvailable && text(personAttrs.friendly_name)) ||
        (typeof attrs.alias === "string" && attrs.alias.trim()) ||
        deviceName(hass, group.deviceId) ||
        (line && line.device_name) ||
        (notify && friendlyName(hass, notify)) ||
        (status && friendlyName(hass, status)) ||
        group.key;
      recipients.push({
        key: group.key,
        name: String(name),
        person: personEntity,
        picture: personAvailable ? imageUrl(hass, personAttrs.entity_picture) : "",
        status,
        count: byKey("sms_count") || null,
        today: byKey("sms_today") || null,
        notify,
        button,
        line,
      });
    }
    recipients.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return recipients;
  }

  function matchLine(group, line) {
    if (group.deviceId && Array.isArray(line.device_ids) && line.device_ids.includes(group.deviceId)) return true;
    return Array.isArray(line.entity_ids) && group.items.some((i) => line.entity_ids.includes(i.entityId));
  }

  function recipientData(hass, recipient) {
    const state = recipient.status ? (hass.states || {})[recipient.status] : undefined;
    const attrs = (state && state.attributes) || {};
    const line = recipient.line || {};
    if (Array.isArray(attrs.sms_log)) return attrs;
    if (recipient.line) {
      return {
        sms_count: line.sms_count,
        sms_today: line.sms_today,
        last_sent: line.last_sent,
        sms_log: Array.isArray(line.sms_log) ? line.sms_log : [],
      };
    }
    return attrs;
  }

  function recipientLog(hass, recipient) {
    const log = recipientData(hass, recipient).sms_log;
    return Array.isArray(log) ? log.filter((item) => item && typeof item === "object").slice(0, HISTORY_MAX) : [];
  }

  function numberOf(value) {
    const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
  }

  function todayCount(hass, recipient) {
    const state = recipient.today ? (hass.states || {})[recipient.today] : undefined;
    if (state && !["unavailable", "unknown"].includes(state.state)) return numberOf(state.state);
    return numberOf(recipientData(hass, recipient).sms_today);
  }

  function summarize(hass, recipients) {
    let today = 0, failed = 0, errors = 0;
    for (const r of recipients) {
      today += todayCount(hass, r);
      failed += recipientLog(hass, r).filter((item) => item.status === "failed").length;
      const state = r.status ? (hass.states || {})[r.status] : undefined;
      let value = state && state.state;
      if ((!state || state.state === "unavailable") && r.line && r.line.status) value = r.line.status;
      if (value === "Error" || value === "Quota" || value === "unavailable") errors += 1;
    }
    return { today, failed, errors };
  }

  function imageUrl(hass, value) {
    if (typeof value !== "string" || !value.trim()) return "";
    const url = value.trim();
    if (/^https?:\/\//i.test(url) || /^data:image\/(png|jpeg|gif|webp|svg\+xml);/i.test(url)) return url;
    if (url.startsWith("/") && !url.startsWith("//")) {
      return typeof hass.hassUrl === "function" ? hass.hassUrl(url) : url;
    }
    return "";
  }

  function initials(name) {
    const words = String(name || "").trim().split(/\s+/).map((word) => {
      const match = word.match(/[\p{L}\p{N}]/u);
      return match ? match[0] : "";
    }).filter(Boolean);
    if (!words.length) return "?";
    const first = words[0];
    const last = words.length > 1 ? words[words.length - 1] : "";
    return (first + last).toLocaleUpperCase();
  }

  function avatarColor(name) {
    let hash = 0;
    for (const ch of String(name || "")) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    return `hsl(${hash % 360}, 48%, 38%)`;
  }

  /** HACS update entity of this integration, if HACS exposes one. */
  function findUpdateEntity(hass) {
    if (!hass) return null;
    const registry = hass.entities || {};
    const states = hass.states || {};
    const devices = hass.devices || {};
    const ownDevices = new Set(integrationEntries(hass).map(([, meta]) => meta.device_id).filter(Boolean));
    const candidates = new Set([
      ...Object.keys(registry).filter((id) => domainOf(id) === "update"),
      ...Object.keys(states).filter((id) => domainOf(id) === "update"),
    ]);
    for (const entityId of candidates) {
      const meta = registry[entityId] || {};
      if (meta.device_id && ownDevices.has(meta.device_id)) return entityId;
      const device = meta.device_id ? devices[meta.device_id] : undefined;
      const haystack = [
        entityId,
        friendlyName(hass, entityId),
        device ? device.name || "" : "",
        device ? device.name_by_user || "" : "",
        device && Array.isArray(device.identifiers) ? JSON.stringify(device.identifiers) : "",
      ]
        .join(" ")
        .toLowerCase();
      if (haystack.includes(DOMAIN) || haystack.includes("free mobile sms")) return entityId;
    }
    return null;
  }

  function formatTime(hass, value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const locale = (hass && hass.locale && hass.locale.language) || (hass && hass.language) || "fr";
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(date);
    } catch (_err) {
      return date.toLocaleString();
    }
  }

  class FreeSMSXAPanel extends HTMLElement {
    constructor() {
      super();
      this._hass = null;
      this._narrow = false;
      this._panel = null;
      this._built = false;
      this._recipient = "__all__";
      this._pickerOpen = false;
      this._pickerOptions = [];
      this._pickerActive = 0;
      this._pickerDoc = null;
      this._onPickerOutside = (ev) => {
        if (!this._pickerOpen || this._pickerContains(ev)) return;
        this._closePicker(false);
      };
      this._onPickerReposition = (ev) => {
        if (this._pickerOpen && !(ev && this._pickerContains(ev))) this._positionPicker();
      };
      this._message = "";
      this._sending = false;
      this._feedback = "";
      this._feedbackKind = "";
      this._signature = "";
      this._brokenImages = new Set();
      this._lines = [];
      this._fetchKey = null;
      this._fetchSeq = 0;
      this._history = new Map();
      this._confirmTest = null;
      this._testing = new Set();
      this._testResults = new Map();
      this.attachShadow({ mode: "open" });
    }

    set hass(hass) {
      this._hass = hass;
      if (!this._built) this._build();
      this._refreshData();
      this._render();
    }

    connectedCallback() {
      if (this._hass) this._refreshData(true);
    }

    disconnectedCallback() {
      this._closePicker(false);
    }

    _refreshData(force = false) {
      const hass = this._hass;
      if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
      const ids = integrationEntries(hass).map(([id]) => id).sort();
      // Unrelated Home Assistant updates do not need another request.
      const previous = this._fetchKey;
      const states = hass.states || {};
      const user = hass.user ? hass.user.id + ":" + Boolean(hass.user.is_admin) : "";
      const changed = !previous || previous.entities !== hass.entities || previous.user !== user
        || previous.panels !== hass.panels
        || previous.ids.length !== ids.length
        || ids.some((id, i) => previous.ids[i] !== id || previous.states[i] !== states[id]);
      if (!force && !changed) return Promise.resolve();
      this._fetchKey = { entities: hass.entities, panels: hass.panels, ids, states: ids.map((id) => states[id]), user };
      const seq = ++this._fetchSeq;
      return Promise.resolve()
        .then(() => hass.callWS({ type: "freesmsxa/panel_data" }))
        .then((result) => {
          if (seq !== this._fetchSeq) return;
          this._lines = result && Array.isArray(result.lines) ? result.lines : [];
          this._render(true);
        })
        .catch(() => {
          if (seq !== this._fetchSeq) return;
          this._lines = [];
          this._render(true);
        });
    }

    get hass() {
      return this._hass;
    }

    set narrow(value) {
      this._narrow = Boolean(value);
      if (this._built) this._render(true);
    }

    set panel(value) {
      this._panel = value;
      if (this._built) this._render(true);
    }

    set route(_value) {}

    _labels() {
      const lang = String((this._hass && this._hass.language) || "fr").toLowerCase();
      return lang.startsWith("fr") ? I18N.fr : I18N.en;
    }

    _build() {
      this._built = true;
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: block;
            min-height: 100vh;
            background: var(--primary-background-color, #fafafa);
            color: var(--primary-text-color, #212121);
            font-family: var(--paper-font-body1_-_font-family, Roboto, sans-serif);
          }
          * { box-sizing: border-box; }
          header {
            position: sticky; top: 0; z-index: 2;
            display: flex; align-items: center; gap: 12px;
            height: var(--header-height, 56px); padding: 0 16px;
            background: var(--app-header-background-color, var(--primary-color, #03a9f4));
            color: var(--app-header-text-color, #fff);
            font-size: 20px;
          }
          .menu-btn { background: none; border: none; color: inherit; font-size: 22px; cursor: pointer; padding: 4px 8px; }
          main { padding: 16px; max-width: 1400px; margin: 0 auto; }
          h2 { font-size: 18px; font-weight: 500; margin: 8px 0 12px; }
          .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
          .card {
            background: var(--ha-card-background, var(--card-background-color, #fff));
            border-radius: var(--ha-card-border-radius, 12px);
            box-shadow: var(--ha-card-box-shadow, 0 2px 4px rgba(0,0,0,.12));
            border: 1px solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
            padding: 16px;
          }
          .card h3 { margin: 0 0 8px; font-size: 17px; font-weight: 500; display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
          .profile-header { align-items: center; margin-bottom: 12px; }
          .profile-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
          .profile-name { overflow-wrap: anywhere; }
          .avatar {
            position: relative; flex: 0 0 48px; width: 48px; height: 48px;
            border-radius: 50%; overflow: hidden; display: inline-flex;
            align-items: center; justify-content: center;
            border: 2px solid var(--divider-color, #e0e0e0);
            color: #fff; font-size: 17px; font-weight: 500; line-height: 1;
          }
          .avatar img {
            position: absolute; inset: 0; width: 100%; height: 100%;
            object-fit: cover; border-radius: 50%;
          }
          .big { font-size: 28px; font-weight: 500; }
          .big small { font-size: 14px; opacity: .7; font-weight: 400; }
          .badge { font-size: 12px; padding: 2px 8px; border-radius: 10px; background: var(--secondary-background-color, #eee); white-space: nowrap; }
          .badge.ok { background: rgba(76, 175, 80, .18); }
          .badge.warn { background: rgba(255, 152, 0, .22); }
          .badge.err { background: rgba(244, 67, 54, .2); }
          dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 12px 0 0; font-size: 14px; }
          dt { opacity: .7; }
          dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
          dd a, .link { color: var(--primary-color, #03a9f4); cursor: pointer; background: none; border: none; font: inherit; padding: 0; text-align: right; }
          .history { margin-top: 12px; font-size: 13px; }
          .history h4 { margin: 0 0 6px; font-size: 13px; font-weight: 500; opacity: .8; }
          .history ul { list-style: none; margin: 0; padding: 0; max-height: 180px; overflow: auto; }
          .history li { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px solid var(--divider-color, #eee); }
          .actions { margin-top: 12px; display: flex; justify-content: flex-end; }
          button.btn {
            border: none; border-radius: 10px; padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer;
            background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff);
          }
          button.btn.secondary { background: var(--secondary-background-color, #e0e0e0); color: var(--primary-text-color, #212121); }
          button:disabled { opacity: .55; cursor: default; }
          .send { margin-top: 20px; }
          label { display: block; font-size: 13px; opacity: .75; margin: 10px 0 4px; }
          textarea {
            width: 100%; border-radius: 10px; border: 1px solid var(--divider-color, #ccc);
            background: var(--input-fill-color, var(--secondary-background-color, #f5f5f5));
            color: var(--primary-text-color, #212121); padding: 10px; font: inherit;
          }
          textarea { min-height: 90px; resize: vertical; }
          .picker { position: relative; z-index: 1; }
          .picker-button {
            width: 100%; min-height: 50px; display: flex; align-items: center; gap: 10px;
            border-radius: 10px; border: 1px solid var(--divider-color, #ccc);
            background: var(--input-fill-color, var(--secondary-background-color, #f5f5f5));
            color: var(--primary-text-color, #212121);
            padding: 6px 12px 6px 8px; font: inherit; text-align: left; cursor: pointer;
          }
          .picker-button:focus-visible, .picker-button[aria-expanded="true"] {
            outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 1px;
          }
          .picker-value { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; }
          .picker-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .picker .avatar { flex: 0 0 36px; width: 36px; height: 36px; font-size: 13px; }
          .avatar-group {
            background: var(--card-background-color, #fff);
            color: var(--primary-text-color, #212121);
          }
          .avatar-group svg { width: 22px; height: 22px; fill: currentColor; }
          .picker-chevron { flex: 0 0 auto; width: 20px; height: 20px; fill: currentColor; opacity: .7; transition: transform .15s; }
          .picker-button[aria-expanded="true"] .picker-chevron { transform: rotate(180deg); }
          .picker-list {
            position: absolute; top: calc(100% + 4px); left: 0;
            width: min(100%, 480px); max-height: 320px; overflow-y: auto;
            padding: 4px; border-radius: 12px;
            border: 1px solid var(--divider-color, #ccc);
            background: var(--card-background-color, #fff);
            color: var(--primary-text-color, #212121);
            box-shadow: 0 6px 20px rgba(0,0,0,.25);
            outline: none; overscroll-behavior: contain;
          }
          .picker-list[hidden] { display: none; }
          .picker-list.up { top: auto; bottom: calc(100% + 4px); }
          .picker-option {
            display: flex; align-items: center; gap: 10px; min-height: 48px;
            padding: 6px 10px 6px 6px; border-radius: 8px; cursor: pointer;
            border: 1px solid transparent;
          }
          .picker-option[aria-selected="true"] {
            background: var(--secondary-background-color, #eeeeee); font-weight: 500;
          }
          .picker-option.active { border-color: var(--primary-color, #03a9f4); }
          @media (hover: hover) {
            .picker-option:hover { background: var(--secondary-background-color, #eeeeee); }
          }
          .picker-check { margin-left: auto; flex: 0 0 18px; text-align: center; font-weight: 600; visibility: hidden; }
          .picker-option[aria-selected="true"] .picker-check { visibility: visible; }
          .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 10px; }
          .counter { font-size: 12px; opacity: .7; }
          .feedback { font-size: 13px; min-height: 1.2em; margin-top: 8px; }
          .feedback.err { color: var(--error-color, #db4437); }
          .feedback.ok { color: var(--success-color, #43a047); }
          .summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
          .tile { padding: 12px 16px; }
          .tile-value { display: block; font-size: 26px; font-weight: 500; line-height: 1.2; }
          .tile-label { display: block; font-size: 13px; color: var(--secondary-text-color, var(--primary-text-color, #555)); }
          .tile.alert .tile-value { color: var(--error-color, #db4437); }
          .filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
          .chip {
            border: 1px solid var(--divider-color, #ccc); border-radius: 16px;
            background: var(--secondary-background-color, #f0f0f0);
            color: var(--primary-text-color, #212121);
            padding: 4px 10px; font: inherit; font-size: 12px; cursor: pointer;
            max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          }
          .chip[aria-pressed="true"], .chip.quick-chip { font-weight: 500; }
          .chip[aria-pressed="true"] { background: var(--primary-color, #03a9f4); border-color: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); }
          .chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0 4px; }
          .chip.quick-chip { font-size: 13px; padding: 6px 12px; }
          .history-toggle { margin-top: 8px; }
          .history ul.expanded { max-height: none; overflow: visible; }
          .confirm {
            margin-top: 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px;
            background: var(--secondary-background-color, #f0f0f0);
            border: 1px solid var(--divider-color, #ccc); overflow-wrap: anywhere;
          }
          .confirm p { margin: 0 0 6px; }
          .confirm blockquote { margin: 0 0 10px; white-space: pre-wrap; }
          .confirm .buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
          @media (max-width: 600px) { .summary { gap: 6px; } .tile { padding: 8px; } .tile-value { font-size: 20px; } .tile-label { font-size: 11px; } }
          .empty { opacity: .8; }
          @media (max-width: 600px) { main { padding: 10px; } .grid { grid-template-columns: 1fr; } }
        </style>
        <header>
          <button class="menu-btn" id="menu" type="button">☰</button>
          <span id="title"></span>
        </header>
        <main>
          <section class="summary" id="summary"></section>
          <h2 id="recipients-title"></h2>
          <div class="grid" id="cards"></div>
          <section class="card send" id="send-section">
            <h3 id="send-title"></h3>
            <label id="recipient-label" for="recipient"></label>
            <div class="picker" id="recipient-picker">
              <button class="picker-button" type="button" id="recipient" aria-haspopup="listbox" aria-expanded="false" aria-controls="recipient-list" aria-labelledby="recipient-label recipient-current">
                <span class="picker-value" id="recipient-current"></span>
                <svg class="picker-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 10l5 5 5-5z"/></svg>
              </button>
              <div class="picker-list" id="recipient-list" role="listbox" aria-labelledby="recipient-label" tabindex="-1" hidden></div>
            </div>
            <div id="quick-section">
              <label id="quick-label"></label>
              <div class="chips" id="quick"></div>
            </div>
            <label id="message-label" for="message"></label>
            <textarea id="message"></textarea>
            <div class="row">
              <span class="counter" id="counter"></span>
              <button class="btn" id="send" type="button"></button>
            </div>
            <div class="feedback" id="feedback" role="status"></div>
          </section>
        </main>
      `;
      const $ = (id) => this.shadowRoot.getElementById(id);
      this._els = {
        summary: $("summary"),
        quickSection: $("quick-section"),
        quickLabel: $("quick-label"),
        quick: $("quick"),
        menu: $("menu"),
        title: $("title"),
        recipientsTitle: $("recipients-title"),
        cards: $("cards"),
        sendSection: $("send-section"),
        sendTitle: $("send-title"),
        recipientLabel: $("recipient-label"),
        recipient: $("recipient"),
        recipientPicker: $("recipient-picker"),
        recipientCurrent: $("recipient-current"),
        recipientList: $("recipient-list"),
        messageLabel: $("message-label"),
        message: $("message"),
        counter: $("counter"),
        send: $("send"),
        feedback: $("feedback"),
      };
      this._els.menu.addEventListener("click", () =>
        this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }))
      );
      this._els.recipient.addEventListener("click", () => {
        if (this._pickerOpen) this._closePicker(true);
        else this._openPicker();
      });
      this._els.recipientList.addEventListener("click", (ev) => {
        const option = ev.target.closest('[role="option"]');
        if (!option) return;
        this._chooseRecipient(Number(option.dataset.optionIndex));
      });
      this._els.recipientPicker.addEventListener("keydown", (ev) => this._pickerKeydown(ev));
      // A quick message only fills the text field; sending still requires Envoyer.
      this._els.quick.addEventListener("click", (ev) => {
        const target = ev.target.closest("[data-quick]");
        if (!target || this._sending) return;
        const presets = this._quickMessages();
        const index = Number(target.dataset.quick);
        if (!Number.isInteger(index) || index < 0 || index >= presets.length) return;
        this._message = presets[index];
        this._els.message.value = this._message;
        this._feedback = "";
        this._feedbackKind = "";
        this._updateCounter();
        this._showFeedback();
        if (typeof this._els.message.focus === "function") this._els.message.focus();
      });
      this._els.message.setAttribute("maxlength", String(MAX_LENGTH));
      this._els.message.addEventListener("input", (ev) => {
        this._message = ev.target.value;
        this._updateCounter();
      });
      // Image errors do not bubble; capture them and reveal the initials underneath.
      this._els.cards.addEventListener("error", (ev) => this._avatarError(ev), true);
      this._els.recipientPicker.addEventListener("error", (ev) => this._avatarError(ev), true);
      // Sending only happens here, on an explicit click.
      this._els.send.addEventListener("click", () => this._send());
      this._els.cards.addEventListener("click", (ev) => {
        const target = ev.target.closest("[data-action]");
        if (!target) return;
        const action = target.dataset.action;
        const recipientKey = target.dataset.recipient;
        if (target.disabled) return;
        if (action === "test") this._requestTest(recipientKey);
        if (action === "test-cancel") {
          this._confirmTest = null;
          this._render(true);
          this._focusAction("test", recipientKey);
        }
        if (action === "test-confirm") this._confirmTestSend(recipientKey);
        if (action === "history-toggle") {
          const view = this._historyView(recipientKey);
          view.expanded = !view.expanded;
          this._render(true);
          this._focusAction("history-toggle", recipientKey);
        }
        if (action === "history-filter") {
          const view = this._historyView(recipientKey);
          const filter = target.dataset.filter;
          if (["all", "sent", "failed"].includes(filter)) {
            view.filter = filter;
            view.expanded = false;
            this._render(true);
            this._focusAction("history-filter", recipientKey, filter);
          }
        }
        if (action === "more-info") this._moreInfo(target.dataset.entity);
      });
    }

    _moreInfo(entityId) {
      if (!entityId) return;
      this.dispatchEvent(
        new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } })
      );
    }

    _stateText(entityId, labels) {
      const state = entityId && this._hass.states ? this._hass.states[entityId] : undefined;
      if (!state) return labels.unavailable;
      if (state.state === "unavailable") return labels.unavailable;
      if (state.state === "unknown") return labels.unknown;
      return labels.states[state.state] || state.state;
    }

    _badgeClass(entityId) {
      const state = entityId && this._hass.states ? this._hass.states[entityId] : undefined;
      if (!state) return "";
      if (state.state === "Last sent") return "ok";
      if (state.state === "Quota") return "warn";
      if (state.state === "Error" || state.state === "unavailable") return "err";
      return "";
    }

    _historyView(key) {
      if (!this._history.has(key)) this._history.set(key, { expanded: false, filter: "all" });
      return this._history.get(key);
    }

    _focusAction(action, key, filter) {
      if (!this.shadowRoot || typeof this.shadowRoot.querySelectorAll !== "function") return;
      for (const el of this.shadowRoot.querySelectorAll("[data-action]")) {
        if (el.dataset.action === action && el.dataset.recipient === key
          && (filter === undefined || el.dataset.filter === filter)) {
          el.focus();
          return;
        }
      }
    }

    _cardHtml(recipient, updateEntity, labels) {
      const states = this._hass.states || {};
      const statusState = recipient.status ? states[recipient.status] : undefined;
      const attrs = recipientData(this._hass, recipient);
      const countState = recipient.count ? states[recipient.count] : undefined;
      const count =
        countState && !["unavailable", "unknown"].includes(countState.state)
          ? countState.state
          : attrs.sms_count ?? "–";
      const todayState = recipient.today ? states[recipient.today] : undefined;
      const today =
        todayState && !["unavailable", "unknown"].includes(todayState.state) ? todayState.state : attrs.sms_today;
      const lastSent = attrs.last_sent ? formatTime(this._hass, attrs.last_sent) : labels.never;
      const link = (entityId, text) =>
        `<button class="link" type="button" data-action="more-info" data-entity="${escapeHtml(entityId)}">${escapeHtml(text ?? entityId)}</button>`;

      const rows = [];
      rows.push(`<dt>${escapeHtml(labels.lastSend)}</dt><dd>${escapeHtml(lastSent)}</dd>`);
      if (today !== undefined && today !== null) {
        rows.push(`<dt>${escapeHtml(labels.today)}</dt><dd>${escapeHtml(today)}</dd>`);
      }
      if (recipient.notify) {
        rows.push(`<dt>${escapeHtml(labels.notify)}</dt><dd>${link(recipient.notify)}</dd>`);
      }
      if (updateEntity) {
        const updateState = states[updateEntity];
        const text = !updateState
          ? labels.unavailable
          : updateState.state === "on"
            ? `${labels.updateAvailable}${updateState.attributes.latest_version ? " : " + updateState.attributes.latest_version : ""}`
            : updateState.state === "off"
              ? labels.upToDate
              : this._stateText(updateEntity, labels);
        rows.push(`<dt>${escapeHtml(labels.update)}</dt><dd>${link(updateEntity, text)}</dd>`);
      }

      const allLog = recipientLog(this._hass, recipient);
      const view = this._historyView(recipient.key);
      const filtered = allLog.filter((item) => view.filter === "all" || item.status === view.filter);
      const log = view.expanded ? filtered : filtered.slice(0, HISTORY_LIMIT);
      const key = escapeHtml(recipient.key);
      const filters = [["all", labels.filterAll], ["sent", labels.filterSent], ["failed", labels.filterFailed]]
        .map(([value, text]) => `<button class="chip" type="button" data-action="history-filter" data-recipient="${key}" data-filter="${value}" aria-pressed="${view.filter === value}">${escapeHtml(text)}</button>`)
        .join("");
      const list = log.length
        ? `<ul class="${view.expanded ? "expanded" : ""}">${log
            .map((item) => {
              const ok = item.status === "sent";
              const detail = ok
                ? `${labels.sent}${item.length !== undefined ? " · " + item.length + " " + labels.chars : ""}`
                : `${labels.failed}${item.error ? " · " + (labels.errors[item.error] || item.error) : ""}`;
              return `<li><span>${escapeHtml(formatTime(this._hass, item.time))}</span><span>${escapeHtml(detail)}</span></li>`;
            })
            .join("")}</ul>`
        : `<div class="empty">${escapeHtml(allLog.length ? labels.historyFilteredEmpty : labels.historyEmpty)}</div>`;
      const toggle = filtered.length > HISTORY_LIMIT
        ? `<div class="history-toggle"><button class="link" type="button" data-action="history-toggle" data-recipient="${key}" aria-expanded="${view.expanded}">${escapeHtml(view.expanded ? labels.less : labels.more)}</button></div>`
        : "";
      const history = `<div class="filters" role="group" aria-label="${escapeHtml(labels.filterHistory)}">${filters}</div>${list}${toggle}`;

      const line = recipient.line;
      const busy = line && this._testing.has(line.entry_id);
      const confirming = line && this._confirmTest && this._confirmTest.entryId === line.entry_id;
      let testButton;
      if (confirming) {
        testButton = `<div class="confirm" role="group" aria-label="${escapeHtml(labels.test)}">
          <p>${escapeHtml(labels.confirmTest)} <strong>${escapeHtml(recipient.name)}</strong> ?</p>
          <blockquote>${escapeHtml(this._confirmTest.message)}</blockquote>
          <div class="buttons">
            <button class="btn secondary" type="button" data-action="test-cancel" data-recipient="${key}" ${busy ? "disabled" : ""}>${escapeHtml(labels.cancel)}</button>
            <button class="btn" type="button" data-action="test-confirm" data-recipient="${key}" ${busy ? "disabled" : ""}>${escapeHtml(busy ? labels.sending : labels.confirm)}</button>
          </div>
        </div>`;
      } else {
        const allowed = Boolean(line && line.can_send_test);
        const title = !line ? labels.testLoading : !allowed ? labels.testDenied : "";
        testButton = `<div class="actions"><button class="btn secondary" type="button" data-action="test" data-recipient="${key}" ${allowed && !busy ? "" : "disabled"} title="${escapeHtml(title)}">${escapeHtml(busy ? labels.sending : labels.test)}</button></div>`;
      }
      const testResult = line && this._testResults.get(line.entry_id);
      if (testResult) {
        testButton += `<div class="feedback ${escapeHtml(testResult.kind)}" role="status">${escapeHtml(testResult.text)}</div>`;
      }

      return `
        <article class="card" data-recipient="${escapeHtml(recipient.key)}">
          <h3 class="profile-header"><span class="profile-row">${this._avatarHtml(recipient)}<span class="profile-name">${escapeHtml(recipient.name)}</span></span><span class="badge ${this._badgeClass(recipient.status)}">${escapeHtml(this._stateText(recipient.status, labels))}</span></h3>
          <div class="big">${escapeHtml(count)} <small>${escapeHtml(labels.count)}</small></div>
          <dl>${rows.join("")}</dl>
          <div class="history"><h4>${escapeHtml(labels.history)}</h4>${history}</div>
          ${testButton}
        </article>
      `;
    }

    _render(force = false) {
      if (!this._built || !this._hass) return;
      const labels = this._labels();
      const recipients = discoverRecipients(this._hass, this._lines);
      const updateEntity = findUpdateEntity(this._hass);
      const signature = JSON.stringify([
        this._hass.language,
        this._narrow,
        recipients,
        updateEntity,
        recipients.map((r) => [r.status, r.count, r.today, r.notify, r.button].map((id) => (id ? this._hass.states[id] : null))),
        updateEntity ? this._hass.states[updateEntity] : null,
        this._sending,
        this._lines,
      ]);
      if (!force && signature === this._signature) return;
      this._signature = signature;

      const panelTitle = (this._panel && this._panel.config && this._panel.config.sidebar_title) || null;
      this._els.title.textContent = panelTitle || labels.title;
      this._els.menu.style.display = this._narrow ? "" : "none";
      this._els.menu.setAttribute("aria-label", labels.menu);
      this._els.recipientsTitle.textContent = labels.recipients;
      const summary = summarize(this._hass, recipients);
      const tile = (value, label, alert) =>
        `<div class="card tile ${alert && value > 0 ? "alert" : ""}"><span class="tile-value">${escapeHtml(value)}</span><span class="tile-label">${escapeHtml(label)}</span></div>`;
      this._els.summary.setAttribute("aria-label", labels.summary);
      this._els.summary.innerHTML =
        tile(summary.today, labels.summaryToday, false) +
        tile(summary.failed, labels.summaryFailed, true) +
        tile(summary.errors, labels.summaryErrors, true);

      if (this._confirmTest && !recipients.some((r) => r.line && r.line.entry_id === this._confirmTest.entryId)) {
        this._confirmTest = null;
      }

      this._els.cards.innerHTML = recipients.length
        ? recipients.map((r) => this._cardHtml(r, updateEntity, labels)).join("")
        : `<div class="card empty"><strong>${escapeHtml(labels.none)}</strong><br>${escapeHtml(labels.noneHint)}</div>`;

      this._els.sendSection.style.display = recipients.length ? "" : "none";
      this._els.sendTitle.textContent = labels.sendTitle;
      this._els.recipientLabel.textContent = labels.recipient;
      this._els.messageLabel.textContent = labels.message;
      this._els.message.placeholder = labels.placeholder;
      this._els.send.textContent = this._sending ? labels.sending : labels.send;
      this._els.send.disabled = this._sending;

      const selectable = recipients.filter((r) => r.notify);
      const valid = selectable.map((r) => r.notify);
      if (!(this._recipient === "__all__" && selectable.length > 1) && !valid.includes(this._recipient)) {
        this._recipient = selectable.length > 1 ? "__all__" : valid[0] || "";
      }
      const previous = this._pickerOptions[this._pickerActive];
      this._pickerOptions = (selectable.length > 1
        ? [{ value: "__all__", name: labels.all, recipient: null }]
        : []).concat(selectable.map((r) => ({ value: r.notify, name: r.name, recipient: r })));
      if (!this._pickerOptions.length || !recipients.length) {
        this._closePicker(false);
      } else if (this._pickerOpen) {
        let active = previous ? this._pickerOptions.findIndex((o) => o.value === previous.value) : -1;
        if (active < 0) active = this._pickerOptions.findIndex((o) => o.value === this._recipient);
        this._pickerActive = Math.max(0, active);
      }
      this._els.recipient.disabled = !this._pickerOptions.length;
      this._renderPicker();
      this._renderQuick();
      this._updateCounter();
      this._showFeedback();
    }

    _avatarHtml(recipient) {
      const picture = recipient.picture && !this._brokenImages.has(recipient.picture)
        ? `<img src="${escapeHtml(recipient.picture)}" alt="" data-avatar="${escapeHtml(recipient.picture)}">`
        : "";
      return `<span class="avatar" aria-hidden="true" style="background-color: ${avatarColor(recipient.name)}"><span>${escapeHtml(initials(recipient.name))}</span>${picture}</span>`;
    }

    _avatarError(ev) {
      const img = ev.target;
      if (img && img.tagName === "IMG" && img.dataset.avatar !== undefined) {
        const url = img.dataset.avatar;
        this._brokenImages.add(url);
        img.remove();
        if (this.shadowRoot && typeof this.shadowRoot.querySelectorAll === "function") {
          for (const other of this.shadowRoot.querySelectorAll("img[data-avatar]")) {
            if (other.dataset.avatar === url) other.remove();
          }
        }
      }
    }

    _pickerOptionHtml(option) {
      const avatar = option.recipient
        ? this._avatarHtml(option.recipient)
        : '<span class="avatar avatar-group" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5C15 14.17 10.33 13 8 13zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg></span>';
      return `${avatar}<span class="picker-name">${escapeHtml(option.name)}</span>`;
    }

    _renderPicker() {
      const current = this._pickerOptions.find((o) => o.value === this._recipient);
      const currentHtml = current ? this._pickerOptionHtml(current) : "";
      if (this._pickerCurrentHtml !== currentHtml) {
        this._els.recipientCurrent.innerHTML = currentHtml;
        this._pickerCurrentHtml = currentHtml;
      }
      const html = this._pickerOptions.map((o, i) =>
        `<div class="picker-option" role="option" id="recipient-option-${i}" data-option-index="${i}" data-value="${escapeHtml(o.value)}" aria-selected="${o.value === this._recipient}">${this._pickerOptionHtml(o)}<span class="picker-check" aria-hidden="true">✓</span></div>`
      ).join("");
      if (this._pickerListHtml !== html) {
        const list = this._els.recipientList;
        const scrollTop = list.scrollTop || 0;
        list.innerHTML = html;
        list.scrollTop = scrollTop;
        this._pickerListHtml = html;
      }
      this._updatePickerActive(false);
      if (this._pickerOpen) this._positionPicker();
    }

    _pickerElements() {
      const list = this._els.recipientList;
      return typeof list.querySelectorAll === "function" ? Array.from(list.querySelectorAll('[role="option"]')) : [];
    }

    _updatePickerActive(scroll) {
      const list = this._els.recipientList;
      this._pickerElements().forEach((el, i) => {
        if (el.classList) el.classList.toggle("active", this._pickerOpen && i === this._pickerActive);
      });
      if (this._pickerOpen && this._pickerOptions[this._pickerActive]) {
        list.setAttribute("aria-activedescendant", "recipient-option-" + this._pickerActive);
        const el = this._pickerElements()[this._pickerActive];
        if (scroll && el) {
          // Scroll only the list, not the whole page.
          const top = el.offsetTop;
          const bottom = top + el.offsetHeight;
          if (top < list.scrollTop) list.scrollTop = top;
          else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
        }
      } else if (typeof list.removeAttribute === "function") {
        list.removeAttribute("aria-activedescendant");
      }
    }

    _pickerContains(ev) {
      if (!ev) return false;
      const path = typeof ev.composedPath === "function" ? ev.composedPath() : [ev.target];
      return path.includes(this._els.recipientPicker) || path.includes(this._els.recipientLabel);
    }

    _openPicker() {
      if (this._pickerOpen || !this._pickerOptions.length) return;
      this._pickerOpen = true;
      this._pickerActive = Math.max(0, this._pickerOptions.findIndex((o) => o.value === this._recipient));
      const list = this._els.recipientList;
      list.hidden = false;
      this._els.recipient.setAttribute("aria-expanded", "true");
      this._positionPicker();
      this._updatePickerActive(true);
      if (typeof list.focus === "function") list.focus({ preventScroll: true });
      const doc = this.ownerDocument;
      if (doc && typeof doc.addEventListener === "function") {
        this._pickerDoc = doc;
        doc.addEventListener("pointerdown", this._onPickerOutside, true);
        doc.addEventListener("click", this._onPickerOutside, true);
        doc.addEventListener("focusin", this._onPickerOutside, true);
        doc.addEventListener("scroll", this._onPickerReposition, true);
      }
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("resize", this._onPickerReposition);
      }
    }

    _closePicker(restoreFocus = false) {
      if (!this._pickerOpen) return;
      this._pickerOpen = false;
      const doc = this._pickerDoc;
      if (doc) {
        doc.removeEventListener("pointerdown", this._onPickerOutside, true);
        doc.removeEventListener("click", this._onPickerOutside, true);
        doc.removeEventListener("focusin", this._onPickerOutside, true);
        doc.removeEventListener("scroll", this._onPickerReposition, true);
        this._pickerDoc = null;
      }
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("resize", this._onPickerReposition);
      }
      this._els.recipientList.hidden = true;
      this._els.recipient.setAttribute("aria-expanded", "false");
      this._updatePickerActive(false);
      if (restoreFocus && typeof this._els.recipient.focus === "function") {
        this._els.recipient.focus({ preventScroll: true });
      }
    }

    _positionPicker() {
      const button = this._els.recipient;
      const list = this._els.recipientList;
      if (!this._pickerOpen || typeof button.getBoundingClientRect !== "function" || typeof window === "undefined") return;
      const rect = button.getBoundingClientRect();
      const height = window.innerHeight || 0;
      if (!height) return;
      const gap = 12;
      const header = this.shadowRoot && typeof this.shadowRoot.querySelector === "function"
        ? this.shadowRoot.querySelector("header") : null;
      const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
      const below = height - rect.bottom - gap;
      const above = rect.top - headerBottom - gap;
      const desired = Math.min(320, list.scrollHeight + 2);
      const up = below < desired && above > below;
      if (list.classList) list.classList.toggle("up", up);
      const available = Math.floor(up ? above : below);
      list.style.maxHeight = Math.max(48, Math.min(320, available)) + "px";
    }

    _chooseRecipient(index) {
      if (!this._pickerOpen) return;
      const option = this._pickerOptions[index];
      if (!option) return;
      // Choosing a recipient only changes the form; sending requires Envoyer.
      this._recipient = option.value;
      this._closePicker(true);
      this._renderPicker();
      this._renderQuick();
    }

    _pickerKeydown(ev) {
      const key = ev.key;
      if (!this._pickerOpen) {
        if (key === "ArrowDown" || key === "ArrowUp") {
          ev.preventDefault();
          this._openPicker();
        }
        return;
      }
      const last = this._pickerOptions.length - 1;
      let next = null;
      if (key === "ArrowDown") next = Math.min(last, this._pickerActive + 1);
      else if (key === "ArrowUp") next = Math.max(0, this._pickerActive - 1);
      else if (key === "Home") next = 0;
      else if (key === "End") next = last;
      else if (key === "Enter" || key === " " || key === "Spacebar") {
        ev.preventDefault();
        this._chooseRecipient(this._pickerActive);
        return;
      } else if (key === "Escape" || key === "Esc") {
        ev.preventDefault();
        ev.stopPropagation();
        this._closePicker(true);
        return;
      } else if (key === "Tab") {
        this._closePicker(true);
        return;
      } else if (typeof key === "string" && key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        const letter = key.toLocaleLowerCase();
        for (let step = 1; step <= this._pickerOptions.length; step++) {
          const i = (this._pickerActive + step) % this._pickerOptions.length;
          if (this._pickerOptions[i].name.toLocaleLowerCase().startsWith(letter)) {
            next = i;
            break;
          }
        }
      }
      if (next !== null) {
        ev.preventDefault();
        this._pickerActive = next;
        this._updatePickerActive(true);
      }
    }

    _updateCounter() {
      this._els.counter.textContent = `${(this._message || "").length} / ${MAX_LENGTH}`;
    }

    _showFeedback() {
      this._els.feedback.textContent = this._feedback;
      this._els.feedback.className = `feedback ${this._feedbackKind}`;
    }

    _quickMessages() {
      if (!this._hass) return [];
      const recipients = discoverRecipients(this._hass, this._lines).filter((r) => r.notify);
      const selected = this._recipient === "__all__"
        ? recipients
        : recipients.filter((r) => r.notify === this._recipient);
      const result = [];
      for (const r of selected) {
        const presets = r.line && Array.isArray(r.line.quick_messages) ? r.line.quick_messages : [];
        for (const preset of presets) {
          if (typeof preset === "string" && preset.trim() && !result.includes(preset)) result.push(preset);
        }
      }
      return result;
    }

    _renderQuick() {
      const labels = this._labels();
      const presets = this._quickMessages();
      this._els.quickLabel.textContent = labels.quick;
      const html = presets.length
        ? presets.map((text, i) => `<button class="chip quick-chip" type="button" data-quick="${i}" title="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join("")
        : `<span class="counter">${escapeHtml(labels.quickEmpty)}</span>`;
      if (this._els.quick.innerHTML !== html) this._els.quick.innerHTML = html;
    }

    _requestTest(key) {
      const recipient = discoverRecipients(this._hass, this._lines).find((r) => r.key === key);
      const line = recipient && recipient.line;
      if (!line || !line.can_send_test || this._testing.has(line.entry_id)) return;
      this._testResults.delete(line.entry_id);
      this._confirmTest = { entryId: line.entry_id, message: String(line.test_message ?? "") };
      this._render(true);
      this._focusAction("test-cancel", key);
    }

    async _confirmTestSend(key) {
      const pending = this._confirmTest;
      const recipient = discoverRecipients(this._hass, this._lines).find((r) => r.key === key);
      const line = recipient && recipient.line;
      if (!pending || !line || pending.entryId !== line.entry_id || !line.can_send_test) return;
      if (this._testing.has(line.entry_id) || typeof this._hass.callWS !== "function") return;
      const labels = this._labels();
      this._testing.add(line.entry_id);
      this._render(true);
      try {
        await this._hass.callWS({
          type: "freesmsxa/send_test",
          config_entry_id: line.entry_id,
          confirmed: true,
          message: pending.message,
        });
        this._testResults.set(line.entry_id, { kind: "ok", text: labels.testSent });
      } catch (err) {
        this._testResults.set(line.entry_id, {
          kind: "err", text: labels.error + " " + ((err && err.message) || err),
        });
      } finally {
        this._testing.delete(line.entry_id);
        if (this._confirmTest === pending) this._confirmTest = null;
        this._render(true);
        this._refreshData(true);
      }
    }

    async _send() {
      if (this._sending || !this._hass || !this._hass.callService) return;
      const labels = this._labels();
      const message = (this._message || "").trim();
      if (!message) {
        this._feedback = labels.empty;
        this._feedbackKind = "err";
        this._showFeedback();
        return;
      }
      const selectable = discoverRecipients(this._hass, this._lines).filter((r) => r.notify).map((r) => r.notify);
      const targets = this._recipient === "__all__" ? selectable : selectable.filter((id) => id === this._recipient);
      if (!targets.length) {
        this._feedback = labels.noNotify;
        this._feedbackKind = "err";
        this._showFeedback();
        return;
      }
      this._sending = true;
      this._els.send.disabled = true;
      this._els.send.textContent = labels.sending;
      try {
        await this._hass.callService("notify", "send_message", { entity_id: targets, message });
        this._message = "";
        this._els.message.value = "";
        this._feedback = targets.length > 1 ? labels.okAll : labels.ok;
        this._feedbackKind = "ok";
      } catch (err) {
        this._feedback = `${labels.error} ${(err && err.message) || err}`;
        this._feedbackKind = "err";
      } finally {
        this._sending = false;
        this._els.send.disabled = false;
        this._els.send.textContent = labels.send;
        this._updateCounter();
        this._showFeedback();
      }
    }
  }

  if (!customElements.get(PANEL_TAG)) {
    customElements.define(PANEL_TAG, FreeSMSXAPanel);
  }
})();
