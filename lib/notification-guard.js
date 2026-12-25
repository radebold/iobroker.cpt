'use strict';

const MOVEMENT_CONFIRM_MS = 30_000;

function validPosition(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) &&
        Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
}

function distanceM(a, b) {
    const rad = n => n * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
        Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function configNumber(value, fallback, min) {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) && n >= min ? n : fallback;
}

class NotificationGuard {
    constructor(saved = {}, { movementM = 100, cooldownMin = 60 } = {}) {
        this.movementM = configNumber(movementM, 100, 1);
        this.cooldownMs = configNumber(cooldownMin, 60, 0) * 60_000;
        this.anchor = saved.anchor && validPosition(saved.anchor.lat, saved.anchor.lon) ? saved.anchor : null;
        this.epoch = Number.isSafeInteger(saved.epoch) && saved.epoch >= 0 ? saved.epoch : 0;
        this.sent = new Map(Object.entries(saved.sent || {}).filter(([, v]) =>
            v && Number.isSafeInteger(v.epoch) && Number.isFinite(v.lastSent) && v.lastSent >= 0));
        this.pendingSince = null;
        this.positionValid = false;
        this.availability = new Map();
    }

    snapshot() {
        return { anchor: this.anchor, epoch: this.epoch, sent: Object.fromEntries(this.sent) };
    }

    // True means a new anchor/epoch must be persisted. Small jitter never moves
    // the anchor: gradual GPS drift cannot create repeated rounding-grid changes.
    observePosition(lat, lon, now = Date.now()) {
        this.positionValid = validPosition(lat, lon);
        if (!this.positionValid) {
            this.pendingSince = null;
            return false;
        }
        const position = { lat, lon };
        if (!this.anchor) {
            this.anchor = position;
            this.epoch++;
            return true;
        }
        if (distanceM(this.anchor, position) < this.movementM) {
            this.pendingSince = null;
            return false;
        }
        if (this.pendingSince === null) this.pendingSince = now;
        if (now - this.pendingSince < MOVEMENT_CONFIRM_MS) return false;
        this.anchor = position;
        this.epoch++;
        this.pendingSince = null;
        return true;
    }

    // Two consecutive successful availability polls are required. Invalid,
    // busy or unknown results never clear the persisted notification latch.
    beginAvailabilityCheck(key) {
        const previous = this.availability.get(key);
        if (previous) previous.checking = true;
    }

    observeAvailability(key, context, valid, now = Date.now()) {
        const previous = this.availability.get(key);
        const free = valid && Number.isFinite(context.freePorts) && context.freePorts > 0;
        this.availability.set(key, {
            context, checkedAt: now,
            consecutiveFree: free ? Math.min(2, (previous?.consecutiveFree || 0) + 1) : 0,
        });
    }

    available(key, maxAgeMs, now = Date.now()) {
        const entry = this.availability.get(key);
        return entry && !entry.checking && entry.consecutiveFree >= 2 && now - entry.checkedAt <= maxAgeMs
            ? entry.context : null;
    }

    canNotify(key, now = Date.now()) {
        if (!this.positionValid || !this.anchor || this.pendingSince !== null) return false;
        const previous = this.sent.get(key);
        return !previous || (previous.epoch !== this.epoch && now - previous.lastSent >= this.cooldownMs);
    }

    reserve(key, now = Date.now()) {
        const previous = this.sent.get(key);
        this.sent.set(key, { epoch: this.epoch, lastSent: now });
        return previous;
    }

    rollback(key, previous) {
        if (previous) this.sent.set(key, previous);
        else this.sent.delete(key);
    }
}

module.exports = { NotificationGuard, configNumber, validPosition };
