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
            v && Number.isSafeInteger(v.epoch) && Number.isFinite(v.lastSent) && v.lastSent >= 0)
            .map(([key, v]) => [key, { epoch: v.epoch, lastSent: v.lastSent,
                // Older 0.7.12 data has no rearmed flag; retain its existing
                // lock and cooldown instead of generating an update alert.
                rearmed: v.rearmed === true }]));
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

    // Two consecutive successful polls confirm an availability phase.
    // Only positive evidence that every port is occupied can rearm a
    // previously sent notification. Unknown/offline/fault is not occupancy.
    beginAvailabilityCheck(key) {
        const previous = this.availability.get(key);
        if (previous) previous.checking = true;
    }

    observeAvailability(key, context, valid, now = Date.now(), maxGapMs = Infinity) {
        const previous = this.availability.get(key);
        const freshPrevious = previous && now >= previous.checkedAt && now - previous.checkedAt <= maxGapMs;
        const free = valid && Number.isFinite(context.freePorts) && context.freePorts > 0;
        const full = valid && context.fullyOccupied === true && context.freePorts === 0 &&
            Number.isInteger(context.portCount) && context.portCount > 0;
        const samePortCount = freshPrevious && previous.context.portCount === context.portCount;
        const consecutiveFull = full ? Math.min(2, (samePortCount ? previous.consecutiveFull || 0 : 0) + 1) : 0;
        this.availability.set(key, {
            context, checkedAt: now,
            consecutiveFree: free ? Math.min(2, (freshPrevious ? previous.consecutiveFree || 0 : 0) + 1) : 0,
            consecutiveFull,
        });

        const sent = this.sent.get(key);
        if (consecutiveFull >= 2 && sent && !sent.rearmed) {
            // Keep the original timestamp: confirmed occupancy cannot bypass
            // the minimum interval between notifications.
            this.sent.set(key, { ...sent, rearmed: true });
            return true;
        }
        return false;
    }

    available(key, maxAgeMs, now = Date.now()) {
        const entry = this.availability.get(key);
        return entry && !entry.checking && entry.consecutiveFree >= 2 && now - entry.checkedAt <= maxAgeMs
            ? entry.context : null;
    }

    canNotify(key, now = Date.now()) {
        if (!this.positionValid || !this.anchor || this.pendingSince !== null) return false;
        const previous = this.sent.get(key);
        return !previous || ((previous.epoch !== this.epoch || previous.rearmed) &&
            now - previous.lastSent >= this.cooldownMs);
    }

    reserve(key, now = Date.now()) {
        const previous = this.sent.get(key);
        this.sent.set(key, { epoch: this.epoch, lastSent: now, rearmed: false });
        return previous;
    }

    rollback(key, previous) {
        if (previous) this.sent.set(key, previous);
        else this.sent.delete(key);
    }
}

module.exports = { NotificationGuard, configNumber, validPosition };
