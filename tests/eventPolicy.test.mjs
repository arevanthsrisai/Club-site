import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../src/lib/registrationCapacity.ts';
import { EVENT_TYPES, EVENT_LABELS, eventTypeOf } from '../src/lib/eventTypes.ts';

test('Hackathon is selectable and legacy events remain General', () => {
    assert.ok(EVENT_TYPES.includes('hackathon'));
    assert.equal(EVENT_LABELS[eventTypeOf('hackathon')], 'Hackathon');
    for (const type of EVENT_TYPES) {
        assert.equal(eventTypeOf(type), type);
        assert.ok(EVENT_LABELS[type].trim());
    }
    for (const missing of [undefined, null, '', 'unknown', 'constructor']) {
        assert.equal(eventTypeOf(missing), 'general');
    }
});

test('cancelled seats are released, forming teams reserve minimum', () => {
    assert.equal(policy.countActiveParticipants([{status:'cancelled'},{status:'forming',participantIds:['leader']}],3),3);
});
test('publication and registration use inclusive opening and exclusive close', () => {
    const e = {publication:'scheduled',publishAt:100,registrationStatus:'open',registrationOpensAt:150,registrationClosesAt:200};
    assert.equal(policy.isPublished(e,99),false);
    assert.equal(policy.isPublished(e,100),true);
    assert.equal(policy.registrationPhase(e,149),'upcoming');
    assert.equal(policy.registrationPhase(e,150),'open');
    assert.equal(policy.registrationPhase(e,200),'closed');
    for(const publication of ['draft','archived']) assert.equal(policy.registrationPhase({...e,publication},160),'closed');
    assert.equal(policy.registrationPhase({...e,status:'past'},160),'closed');
});

import {readFileSync} from 'node:fs';
const source = path => readFileSync(`src/${path}`, 'utf8');
test('draft, archived and future events stay outside public Firestore paths', () => {
    for (const publication of ['draft','archived','scheduled']) assert.equal(policy.isPublished({publication,publishAt:200},100),false);
    assert.ok(source('app/api/admin/events/create/route.ts').includes('isPublished(event) ? "events" : "event_drafts"'));
    assert.ok(source('app/api/admin/events/route.ts').includes('isPublished(next) ? live : hidden'));
    assert.ok(source('services/eventPublication.ts').includes("fresh.publication !== 'scheduled' || !isPublished(fresh)"));
    assert.ok(!source('services/events.ts').includes('event_drafts'));
});
test('granular event grants are alternatives, never anonymous access', () => {
    for (const op of ['create','export']) {
        const route = source(`app/api/admin/events/${op}/route.ts`);
        assert.ok(route.includes('if (!ctx) return unauthorized()'));
        assert.ok(route.includes(`!hasPermission(ctx, "events.manage") && !hasPermission(ctx, "events.${op}")`));
    }
});
