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
  const HISTORY_LIMIT = 10;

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
  function discoverRecipients(hass) {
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

    const recipients = [];
    for (const group of groups.values()) {
      const byDomain = (domain) => group.items.filter((i) => domainOf(i.entityId) === domain).map((i) => i.entityId);
      const sensors = group.items.filter((i) => domainOf(i.entityId) === "sensor");
      const withLog = sensors.find((i) => Array.isArray(((states[i.entityId] || {}).attributes || {}).sms_log));
      const byKey = (key) => (sensors.find((i) => i.meta.translation_key === key) || {}).entityId;
      const status = (withLog && withLog.entityId) || byKey("sms_status") || null;
      const notify = byDomain("notify")[0] || null;
      const button = byDomain("button")[0] || null;
      if (!status && !notify && !button) continue;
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
      });
    }
    recipients.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return recipients;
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
      this._message = "";
      this._sending = false;
      this._feedback = "";
      this._feedbackKind = "";
      this._signature = "";
      this._brokenImages = new Set();
      this.attachShadow({ mode: "open" });
    }

    set hass(hass) {
      this._hass = hass;
      if (!this._built) this._build();
      this._render();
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
          select, textarea {
            width: 100%; border-radius: 10px; border: 1px solid var(--divider-color, #ccc);
            background: var(--input-fill-color, var(--secondary-background-color, #f5f5f5));
            color: var(--primary-text-color, #212121); padding: 10px; font: inherit;
          }
          textarea { min-height: 90px; resize: vertical; }
          .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 10px; }
          .counter { font-size: 12px; opacity: .7; }
          .feedback { font-size: 13px; min-height: 1.2em; margin-top: 8px; }
          .feedback.err { color: var(--error-color, #db4437); }
          .feedback.ok { color: var(--success-color, #43a047); }
          .empty { opacity: .8; }
          @media (max-width: 600px) { main { padding: 10px; } .grid { grid-template-columns: 1fr; } }
        </style>
        <header>
          <button class="menu-btn" id="menu" type="button">☰</button>
          <span id="title"></span>
        </header>
        <main>
          <h2 id="recipients-title"></h2>
          <div class="grid" id="cards"></div>
          <section class="card send" id="send-section">
            <h3 id="send-title"></h3>
            <label id="recipient-label" for="recipient"></label>
            <select id="recipient"></select>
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
        menu: $("menu"),
        title: $("title"),
        recipientsTitle: $("recipients-title"),
        cards: $("cards"),
        sendSection: $("send-section"),
        sendTitle: $("send-title"),
        recipientLabel: $("recipient-label"),
        recipient: $("recipient"),
        messageLabel: $("message-label"),
        message: $("message"),
        counter: $("counter"),
        send: $("send"),
        feedback: $("feedback"),
      };
      this._els.menu.addEventListener("click", () =>
        this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }))
      );
      this._els.recipient.addEventListener("change", (ev) => {
        this._recipient = ev.target.value;
      });
      this._els.message.setAttribute("maxlength", String(MAX_LENGTH));
      this._els.message.addEventListener("input", (ev) => {
        this._message = ev.target.value;
        this._updateCounter();
      });
      // Image errors do not bubble; capture them and reveal the initials underneath.
      this._els.cards.addEventListener("error", (ev) => {
        const img = ev.target;
        if (img && img.tagName === "IMG" && img.dataset.avatar !== undefined) {
          this._brokenImages.add(img.dataset.avatar);
          img.remove();
        }
      }, true);
      // Sending only happens here, on an explicit click.
      this._els.send.addEventListener("click", () => this._send());
      this._els.cards.addEventListener("click", (ev) => {
        const target = ev.target.closest("[data-action]");
        if (!target) return;
        const action = target.dataset.action;
        if (action === "test") this._pressTest(target.dataset.entity);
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

    _cardHtml(recipient, updateEntity, labels) {
      const states = this._hass.states || {};
      const statusState = recipient.status ? states[recipient.status] : undefined;
      const attrs = (statusState && statusState.attributes) || {};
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

      const log = Array.isArray(attrs.sms_log) ? attrs.sms_log.slice(0, HISTORY_LIMIT) : [];
      const history = log.length
        ? `<ul>${log
            .map((item) => {
              const ok = item && item.status === "sent";
              const detail = ok
                ? `${labels.sent}${item.length !== undefined ? " · " + item.length + " " + labels.chars : ""}`
                : `${labels.failed}${item && item.error ? " · " + (labels.errors[item.error] || item.error) : ""}`;
              return `<li><span>${escapeHtml(formatTime(this._hass, item && item.time))}</span><span>${escapeHtml(detail)}</span></li>`;
            })
            .join("")}</ul>`
        : `<div class="empty">${escapeHtml(labels.historyEmpty)}</div>`;

      const testButton = recipient.button
        ? `<button class="btn secondary" type="button" data-action="test" data-entity="${escapeHtml(recipient.button)}">${escapeHtml(labels.test)}</button>`
        : "";

      const picture = recipient.picture && !this._brokenImages.has(recipient.picture)
        ? `<img src="${escapeHtml(recipient.picture)}" alt="" data-avatar="${escapeHtml(recipient.picture)}">`
        : "";
      return `
        <article class="card" data-recipient="${escapeHtml(recipient.key)}">
          <h3 class="profile-header"><span class="profile-row"><span class="avatar" aria-hidden="true" style="background-color: ${avatarColor(recipient.name)}"><span>${escapeHtml(initials(recipient.name))}</span>${picture}</span><span class="profile-name">${escapeHtml(recipient.name)}</span></span><span class="badge ${this._badgeClass(recipient.status)}">${escapeHtml(this._stateText(recipient.status, labels))}</span></h3>
          <div class="big">${escapeHtml(count)} <small>${escapeHtml(labels.count)}</small></div>
          <dl>${rows.join("")}</dl>
          <div class="history"><h4>${escapeHtml(labels.history)}</h4>${history}</div>
          ${testButton ? `<div class="actions">${testButton}</div>` : ""}
        </article>
      `;
    }

    _render(force = false) {
      if (!this._built || !this._hass) return;
      const labels = this._labels();
      const recipients = discoverRecipients(this._hass);
      const updateEntity = findUpdateEntity(this._hass);
      const signature = JSON.stringify([
        this._hass.language,
        this._narrow,
        recipients,
        updateEntity,
        recipients.map((r) => [r.status, r.count, r.today, r.notify, r.button].map((id) => (id ? this._hass.states[id] : null))),
        updateEntity ? this._hass.states[updateEntity] : null,
        this._sending,
      ]);
      if (!force && signature === this._signature) return;
      this._signature = signature;

      const panelTitle = (this._panel && this._panel.config && this._panel.config.sidebar_title) || null;
      this._els.title.textContent = panelTitle || labels.title;
      this._els.menu.style.display = this._narrow ? "" : "none";
      this._els.menu.setAttribute("aria-label", labels.menu);
      this._els.recipientsTitle.textContent = labels.recipients;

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
      const options = (selectable.length > 1 ? [`<option value="__all__">${escapeHtml(labels.all)}</option>`] : []).concat(
        selectable.map((r) => `<option value="${escapeHtml(r.notify)}">${escapeHtml(r.name)}</option>`)
      );
      const html = options.join("");
      if (this._els.recipient.innerHTML !== html) this._els.recipient.innerHTML = html;
      const valid = selectable.map((r) => r.notify);
      if (!(this._recipient === "__all__" && selectable.length > 1) && !valid.includes(this._recipient)) {
        this._recipient = selectable.length > 1 ? "__all__" : valid[0] || "";
      }
      this._els.recipient.value = this._recipient;
      this._updateCounter();
      this._showFeedback();
    }

    _updateCounter() {
      this._els.counter.textContent = `${(this._message || "").length} / ${MAX_LENGTH}`;
    }

    _showFeedback() {
      this._els.feedback.textContent = this._feedback;
      this._els.feedback.className = `feedback ${this._feedbackKind}`;
    }

    async _pressTest(entityId) {
      if (!entityId || !this._hass || !this._hass.callService) return;
      const labels = this._labels();
      try {
        await this._hass.callService("button", "press", { entity_id: entityId });
        this._feedback = labels.testSent;
        this._feedbackKind = "ok";
      } catch (err) {
        this._feedback = `${labels.error} ${(err && err.message) || err}`;
        this._feedbackKind = "err";
      }
      this._showFeedback();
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
      const selectable = discoverRecipients(this._hass).filter((r) => r.notify).map((r) => r.notify);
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
