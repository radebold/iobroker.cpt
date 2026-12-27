'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NotificationGuard, validPosition } = require('../lib/notification-guard');
const start = 1_000_000;
const MIN = 60_000;
const lat = 48.70049;
const lon = 9.15049;
const key = '123';
const station = { freePorts: 1, stationName: 'Teststation' };
function parked(options) {
    const guard = new NotificationGuard({}, options);
    guard.observePosition(lat, lon, start);
    guard.reserve(key, start);
    return guard;
}

test('GPS jitter across old rounding boundary and arbitrarily long parking do not rearm', () => {
    const g = parked();
    for (let i = 1; i < 10; i++) {
        g.observePosition(lat + (i % 2 ? 0.00002 : -0.00002), lon, start + i * 60 * MIN);
        assert.equal(g.canNotify(key, start + i * 60 * MIN), false);
    }
});
test('movement requires confirmation and independently respects cooldown', () => {
    const g = parked();
    g.observePosition(lat + 0.0015, lon, start + MIN);
    assert.equal(g.canNotify(key, start + MIN), false);
    g.observePosition(lat + 0.0015, lon, start + MIN + 29_999);
    assert.equal(g.epoch, 1);
    g.observePosition(lat + 0.0015, lon, start + MIN + 30_000);
    assert.equal(g.epoch, 2);
    assert.equal(g.canNotify(key, start + 59 * MIN), false);
    assert.equal(g.canNotify(key, start + 60 * MIN), true);
    g.reserve(key, start + 60 * MIN);
    assert.equal(g.canNotify(key, start + 120 * MIN), false);
});
test('isolated GPS jump is ignored, even after long cooldown', () => {
    const g = parked();
    g.observePosition(lat + 0.002, lon, start + 120 * MIN);
    g.observePosition(lat, lon, start + 120 * MIN + 5000);
    assert.equal(g.epoch, 1);
    assert.equal(g.canNotify(key, start + 121 * MIN), false);
});
test('invalid GPS suppresses notifications and cannot reset the latch', () => {
    const g = parked();
    assert.equal(validPosition(0, 0), false);
    g.observePosition(NaN, lon, start + 120 * MIN);
    assert.equal(g.canNotify('other', start + 120 * MIN), false);
    g.observePosition(lat, lon, start + 121 * MIN);
    assert.equal(g.canNotify(key, start + 121 * MIN), false);
    assert.equal(g.canNotify('other', start + 121 * MIN), true);
});
test('busy, unknown, fluctuating and stale station results do not rearm', () => {
    const g = parked();
    g.observeAvailability(key, station, true, start);
    assert.equal(g.available(key, 10 * MIN, start), null);
    g.observeAvailability(key, { freePorts: 0 }, false, start + MIN);
    g.observeAvailability(key, station, true, start + 2 * MIN);
    assert.equal(g.available(key, 10 * MIN, start + 2 * MIN), null);
    g.observeAvailability(key, station, true, start + 3 * MIN);
    assert.equal(g.available(key, 10 * MIN, start + 3 * MIN), station);
    g.beginAvailabilityCheck(key);
    assert.equal(g.available(key, 10 * MIN, start + 3 * MIN), null);
    g.observeAvailability(key, station, true, start + 4 * MIN);
    assert.equal(g.available(key, 10 * MIN, start + 15 * MIN), null);
    assert.equal(g.canNotify(key, start + 180 * MIN), false);
});
test('restart retains per-station latch, independent stations are allowed', () => {
    const g = parked();
    const restarted = new NotificationGuard(JSON.parse(JSON.stringify(g.snapshot())));
    restarted.observePosition(lat + 0.00004, lon, start + 180 * MIN);
    assert.equal(restarted.canNotify(key, start + 180 * MIN), false);
    assert.equal(restarted.canNotify('other', start + 180 * MIN), true);
});
test('custom cooldown, zero cooldown and a confirmed trip returning to origin', () => {
    const g = parked({ cooldownMin: 15 });
    g.observePosition(lat + 0.002, lon, start + MIN);
    g.observePosition(lat + 0.002, lon, start + 2 * MIN);
    g.observePosition(lat, lon, start + 3 * MIN);
    g.observePosition(lat, lon, start + 4 * MIN);
    assert.equal(g.canNotify(key, start + 14 * MIN), false);
    assert.equal(g.canNotify(key, start + 15 * MIN), true);
    const zero = parked({ cooldownMin: 0 });
    zero.observePosition(lat + 0.002, lon, start + 100);
    zero.observePosition(lat + 0.002, lon, start + 30_100);
    assert.equal(zero.canNotify(key, start + 30_100), true);
    zero.reserve(key, start + 30_100);
    assert.equal(zero.canNotify(key, start + 50 * MIN), false);
});

const occupied = { freePorts: 0, portCount: 2, fullyOccupied: true };
const oneFree = { freePorts: 1, portCount: 2, fullyOccupied: false };
const twoFree = { freePorts: 2, portCount: 2, fullyOccupied: false };

test('parked car: two confirmed fully occupied polls rearm, cooldown still applies', () => {
    const g = parked();
    assert.equal(g.observeAvailability(key, occupied, true, start + MIN), false);
    assert.equal(g.canNotify(key, start + 60 * MIN), false);
    assert.equal(g.observeAvailability(key, occupied, true, start + 2 * MIN), true);
    assert.equal(g.available(key, 10 * MIN, start + 2 * MIN), null);
    g.observeAvailability(key, oneFree, true, start + 3 * MIN);
    assert.equal(g.available(key, 10 * MIN, start + 3 * MIN), null);
    g.observeAvailability(key, oneFree, true, start + 4 * MIN);
    assert.equal(g.available(key, 10 * MIN, start + 4 * MIN), oneFree);
    assert.equal(g.canNotify(key, start + 59 * MIN), false);
    assert.equal(g.canNotify(key, start + 60 * MIN), true);
    assert.equal(g.sent.get(key).lastSent, start);
    g.reserve(key, start + 60 * MIN);
    assert.equal(g.canNotify(key, start + 180 * MIN), false);
});

test('one busy poll, API errors, offline/fault and 1/2 to 2/2 never rearm', () => {
    const g = parked();
    const samples = [
        [oneFree, true], [twoFree, true], [twoFree, true],
        [occupied, true], [occupied, false], [occupied, true],
        [{ freePorts: 0, portCount: 2, fullyOccupied: false }, true],
        [{ freePorts: 0, portCount: 2, fullyOccupied: false }, true],
        [oneFree, true], [oneFree, true], [twoFree, true],
    ];
    samples.forEach(([context, valid], i) => {
        assert.equal(g.observeAvailability(key, context, valid, start + (i + 1) * MIN), false);
    });
    assert.equal(g.canNotify(key, start + 120 * MIN), false);
});

test('full occupancy confirmations cannot span stale poll gaps or mismatched port counts', () => {
    const g = parked();
    g.observeAvailability(key, occupied, true, start + MIN, 10 * MIN);
    assert.equal(g.observeAvailability(key, occupied, true, start + 30 * MIN, 10 * MIN), false);
    assert.equal(g.observeAvailability(key, { ...occupied, portCount: 1 }, true, start + 31 * MIN, 10 * MIN), false);
    assert.equal(g.observeAvailability(key, occupied, true, start + 32 * MIN, 10 * MIN), false);
    assert.equal(g.canNotify(key, start + 180 * MIN), false);
});

test('confirmed occupancy rearm and cooldown survive restart; old 0.7.12 data does not rearm by itself', () => {
    const savedFrom12 = { anchor: { lat, lon }, epoch: 1, sent: { [key]: { epoch: 1, lastSent: start } } };
    const g = new NotificationGuard(savedFrom12);
    g.observePosition(lat, lon, start + MIN);
    assert.equal(g.canNotify(key, start + 180 * MIN), false);
    g.observeAvailability(key, occupied, true, start + 2 * MIN);
    g.observeAvailability(key, occupied, true, start + 3 * MIN);
    const restarted = new NotificationGuard(JSON.parse(JSON.stringify(g.snapshot())));
    restarted.observePosition(lat, lon, start + 4 * MIN);
    assert.equal(restarted.canNotify(key, start + 59 * MIN), false);
    assert.equal(restarted.available(key, 10 * MIN, start + 60 * MIN), null);
    restarted.observeAvailability(key, oneFree, true, start + 60 * MIN);
    restarted.observeAvailability(key, oneFree, true, start + 61 * MIN);
    assert.equal(restarted.available(key, 10 * MIN, start + 61 * MIN), oneFree);
    assert.equal(restarted.canNotify(key, start + 61 * MIN), true);
    restarted.reserve(key, start + 61 * MIN);
    assert.equal(restarted.canNotify(key, start + 180 * MIN), false);
});

test('confirmed occupancy is per station, not a global unlock', () => {
    const g = parked();
    g.reserve('other', start);
    g.observeAvailability(key, occupied, true, start + MIN);
    g.observeAvailability(key, occupied, true, start + 2 * MIN);
    assert.equal(g.canNotify(key, start + 60 * MIN), true);
    assert.equal(g.canNotify('other', start + 60 * MIN), false);
});
