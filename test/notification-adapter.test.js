'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

class FakeAdapter {
    constructor(options) {
        this.config = options.config;
        this.states = options.states;
        this.dispatched = [];
        this.log = { info() {}, warn() {}, error() {}, debug() {} };
    }
    on() {}
    async setStateAsync(id, state) { this.states.set(id, state); }
    async getStateAsync(id) { return this.states.get(id); }
    sendTo(instance, command, payload) { this.dispatched.push({ instance, command, payload }); }
}
const load = Module._load;
let createAdapter;
try {
    Module._load = function (id, ...args) {
        if (id === '@iobroker/adapter-core') return { Adapter: FakeAdapter };
        if (id === 'axios') return {};
        return load.call(this, id, ...args);
    };
    createAdapter = require('../main');
} finally { Module._load = load; }

const key = '123';
const prefix = 'stations.test.park';
const context = { stationPrefixRel: prefix, stationName: 'Park', city: 'Test', freePorts: 1, portCount: 2 };
const config = {
    notifyCooldownMin: 60, notifyMovementM: 100, notifySocBelow: 30, notifyMaxDistanceM: 500,
    channels: [{ enabled: true, instance: 'open-wa.0', user: 'test', label: 'Test' }],
    subscriptions: [
        { enabled: true, station: '__ALL__', recipient: 'Test' },
        { enabled: true, station: prefix, recipient: 'test' },
    ],
};
async function adapter(states = new Map(), configOverride = {}) {
    const a = createAdapter({ config: { ...config, ...configOverride }, states });
    a.carLat = 48.7; a.carLon = 9.15; a.carSoc = 20; a.notificationGpsValid = true;
    states.set(prefix + '.distance.m', { val: 250 });
    await a.loadNotificationMemory();
    await a.updateNotificationPosition();
    return a;
}
function confirm(a) {
    a.notifyGuard.observeAvailability(key, context, true);
    a.notifyGuard.observeAvailability(key, context, true);
}

test('real adapter dispatches once even with concurrent triggers and overlapping subscriptions, restart stays silent', async () => {
    const a = await adapter();
    a.notifyGuard.observeAvailability(key, context, true);
    await a.attemptNotifyForStation(key, 'poll');
    assert.equal(a.dispatched.length, 0);
    a.notifyGuard.observeAvailability(key, context, true);
    await Promise.all([
        a.attemptNotifyForStation(key, 'poll'),
        a.attemptNotifyForStation(key, 'gps'),
        a.handleCarContextChange('soc'),
    ]);
    assert.equal(a.dispatched.length, 1);
    assert.match(a.dispatched[0].payload.text, /Ladestation Park in Test ist nun frei \(1\/2\)/);
    const mem = JSON.parse(a.states.get('tools.notificationMemory').val);
    assert.equal(mem.sent[key].epoch, mem.epoch);

    const b = await adapter(a.states);
    confirm(b);
    await b.handleCarContextChange('soc');
    assert.equal(b.dispatched.length, 0);
    b.notifyGuard.observeAvailability(key, { ...context, freePorts: 0 }, false);
    confirm(b);
    await b.attemptNotifyForStation(key, 'poll');
    assert.equal(b.dispatched.length, 0);
});

test('missing channel does not consume latch; filters still apply', async () => {
    const a = await adapter(new Map(), { channels: [] });
    confirm(a);
    await a.attemptNotifyForStation(key, 'poll');
    assert.equal(a.notifyGuard.sent.has(key), false);
    a.config.channels = config.channels;
    a.carSoc = 80;
    await a.attemptNotifyForStation(key, 'soc');
    assert.equal(a.dispatched.length, 0);
    a.carSoc = 20;
    a.states.set(prefix + '.distance.m', { val: 900 });
    await a.attemptNotifyForStation(key, 'gps');
    assert.equal(a.dispatched.length, 0);
    a.states.set(prefix + '.distance.m', { val: 250 });
    await a.attemptNotifyForStation(key, 'gps');
    assert.equal(a.dispatched.length, 1);
});

test('failed persistent write blocks dispatch and retries safely', async () => {
    const a = await adapter();
    confirm(a);
    const setState = a.setStateAsync.bind(a);
    a.setStateAsync = async () => { throw new Error('test DB failure'); };
    await a.attemptNotifyForStation(key, 'poll');
    assert.equal(a.dispatched.length, 0);
    assert.equal(a.notifyGuard.sent.has(key), false);
    a.setStateAsync = setState;
    await a.attemptNotifyForStation(key, 'poll');
    assert.equal(a.dispatched.length, 1);
});

test('explicit test notification bypasses normal latch', async () => {
    const a = await adapter();
    confirm(a);
    await a.attemptNotifyForStation(key, 'poll');
    await a.notifySubscribers({ ...context, isTest: true });
    assert.equal(a.dispatched.length, 2);
    assert.match(a.dispatched[1].payload.text, /^TEST:/);
});

test('poll integration: one free sample, API error, two free samples, isolated busy spike never spams', async () => {
    const a = await adapter();
    const st = { enabled: true, deviceId1: 123, name: 'Park' };
    const stationData = status => ({
        city: 'Test', latitude: 48.7, longitude: 9.15,
        portsInfo: { ports: [{ status }, { status: 'occupied' }] },
    });
    let payload;
    a.safeFetch = async () => payload;
    a.ensureCityChannel = async () => {};
    a.ensureStationObjects = async () => {};
    a.ensurePortObjects = async (p, n) => p + '.ports.' + n;
    a.updateStateIfChanged = async (id, val) => a.states.set(id, { val });
    a.updateDistanceForStation = async (p) => a.states.set(p + '.distance.m', { val: 250 });
    a.updateStatusAgeMin = async () => {};
    a.cleanupObsoletePortStates = async () => {};
    a.cleanupObsoleteStations = async () => {};
    a.scheduleVisHtmlUpdate = () => {};
    a.scheduleNearestType2Update = () => {};
    payload = stationData('available');
    await a.updateAllStations([st]);
    assert.equal(a.dispatched.length, 0);
    payload = null;
    await a.updateAllStations([st]);
    payload = stationData('available');
    await a.updateAllStations([st]);
    assert.equal(a.dispatched.length, 0);
    await Promise.all([a.updateAllStations([st]), a.updateAllStations([st])]);
    assert.equal(a.dispatched.length, 1);
    payload = stationData('occupied');
    await a.updateAllStations([st]);
    payload = stationData('available');
    await a.updateAllStations([st]);
    await a.updateAllStations([st]);
    assert.equal(a.dispatched.length, 1);
});

test('parked for two days: only newly freed station sends, even across a restart and concurrent triggers', async (t) => {
    let now = 1_000_000;
    t.mock.method(Date, 'now', () => now);
    const a = await adapter();
    const st = { enabled: true, deviceId1: 123, deviceId2: 456, name: 'Park' };

    function wire(a) {
        const payloads = new Map();
        a.safeFetch = async (id) => payloads.get(id);
        a.ensureCityChannel = async () => {};
        a.ensureStationObjects = async () => {};
        a.ensurePortObjects = async (p, n) => p + '.ports.' + n;
        a.updateStateIfChanged = async (id, val) => a.states.set(id, { val });
        a.updateDistanceForStation = async (p) => a.states.set(p + '.distance.m', { val: 250 });
        a.updateStatusAgeMin = async () => {};
        a.cleanupObsoletePortStates = async () => {};
        a.cleanupObsoleteStations = async () => {};
        a.scheduleVisHtmlUpdate = () => {};
        a.scheduleNearestType2Update = () => {};
        return async (p1, p2) => {
            const data = (status) => status === null ? null : ({
                city: 'Test', latitude: 48.7, longitude: 9.15,
                portsInfo: { ports: [{ statusV2: status }] },
            });
            now += 5 * 60_000;
            payloads.set(123, data(p1));
            payloads.set(456, data(p2));
            await a.updateAllStations([st]);
        };
    }

    const poll = wire(a);
    await poll('available', 'charging');
    await poll('available', 'charging');
    assert.equal(a.dispatched.length, 1);
    const firstSent = a.notifyGuard.sent.get(key).lastSent;
    const positionEpoch = a.notifyGuard.epoch;
    await poll('available', 'available');
    await poll('available', 'available');
    await poll('occupied', 'charging');
    await poll('charging', 'charging');
    assert.equal(a.notifyGuard.sent.get(key).rearmed, true);
    await poll('available', 'charging');
    await poll('available', 'charging');
    assert.equal(a.dispatched.length, 1, 'cooldown must still hold');

    // The adapter restarts while the opportunity is waiting for cooldown.
    const b = await adapter(a.states);
    const pollB = wire(b);
    assert.equal(b.notifyGuard.sent.get(key).rearmed, true);
    assert.equal(b.notifyGuard.sent.get(key).lastSent, firstSent);
    assert.equal(b.notifyGuard.epoch, positionEpoch);
    now = firstSent + 60 * 60_000;
    await pollB('available', 'charging');
    await pollB('available', 'charging');
    await Promise.all([b.handleCarContextChange('soc'), b.attemptNotifyForStation(key, 'gps')]);
    assert.equal(b.dispatched.length, 1, 'available after cooldown sends once');
    assert.equal(b.notifyGuard.sent.get(key).rearmed, false);

    // Days later at the same GPS position: partial API failure, fault,
    // a one-poll busy spike and 1/2 -> 2/2 cannot manufacture occupancy.
    now += 2 * 24 * 60 * 60_000;
    await pollB('charging', null);
    await pollB('charging', null);
    await pollB('charging', 'faulted');
    await pollB('charging', 'faulted');
    await pollB('occupied', 'occupied');
    await pollB('available', 'charging');
    await pollB('available', 'available');
    await pollB('available', 'available');
    assert.equal(b.dispatched.length, 1);
    assert.equal(b.notifyGuard.sent.get(key).rearmed, false);

    await pollB('in_use', 'occupied');
    await pollB('in_use', 'charging');
    await pollB('available', 'occupied');
    assert.equal(b.dispatched.length, 1, 'first free sample is not enough');
    await pollB('available', 'occupied');
    assert.equal(b.dispatched.length, 2, 'new confirmed opportunity while parked');
    assert.equal(b.notifyGuard.epoch, positionEpoch);
    await pollB('available', 'available');
    await pollB('available', 'available');
    assert.equal(b.dispatched.length, 2);
});
