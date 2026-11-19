import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REAL_PLACES, buildPlaceManifest, parseAt, placeOfVillage } from './real-places';

const village = (slug: string, name: string, gridX = 0) => ({ slug, name, gridX, gridY: 0, gridWidth: 1, gridHeight: 1, tmjUrl: '', tilesetBaseUrl: '', createdAt: 1, updatedAt: 1 });
const agent = (id: string, name: string, description: string, mapName: string | undefined, x = 3, y = 4, extra: Record<string, unknown> = {}) => ({
  url: `https://ainize.ai/agents/${id}/.well-known/agent.json`, card: { name, description }, state: { x, y, mapName }, isPlaced: true, creator: '0x', timestamp: 1, ...extra,
}) as never;

test('the Uncommon Gallery: its halls, its artists\' studios, the guide first, and a way to each agent', () => {
  const place = REAL_PLACES['uncommon-gallery'];
  const villages = [village('uncommon-village', 'Uncommon Village'), village('uncommon-opencall', 'Uncommon Opencall Village'), village('parkjuhong', '박주홍'), village('happy-village', 'Happy Village')];
  const m = buildPlaceManifest(place, villages, [
    agent('rickkim-1', 'RickKim', '팝아트 작가 릭킴의 예술관', 'uncommon-village', 12, 25, { spriteUrl: '/production/sprites/rick.png' }),
    agent('wony-1', 'Wony', 'Uncommon Open Call 전시를 안내하는 공식 AI 에이전트', 'uncommon-opencall'),
    agent('old-1', '옛 기록', '나는 작가다', 'Uncommon Village'),                       // a record that names the village, not its slug
    agent('park-1', '박주홍', '나는 언커먼멤버십 작가이다', 'parkjuhong'),              // a studio: says it belongs
    agent('other-1', '이웃', '나는 이 마을 주민이다', 'happy-village'),                 // not of this place
    agent('lost-1', '집 없는 작가', '언커먼 작가', undefined),                          // not placed anywhere
    agent('off-1', '내려간 작가', '언커먼 작가', 'uncommon-village', 1, 1, { isPlaced: false }),
  ], 'https://ainspace.example/', 1000);
  assert.deepEqual(m.residents.map((r) => [r.name, r.role, r.village.slug, r.village.kind]), [
    ['Wony', 'guide', 'uncommon-opencall', 'hall'], ['RickKim', 'artist', 'uncommon-village', 'hall'], ['옛 기록', 'artist', 'uncommon-village', 'hall'], ['박주홍', 'artist', 'parkjuhong', 'studio']]);
  const rick = m.residents.find((r) => r.name === 'RickKim')!;
  assert.equal(rick.id, 'rickkim-1');
  assert.equal(rick.a2aUrl, 'https://ainize.ai/agents/rickkim-1');                      // the agent itself, not a copy
  assert.equal(rick.cardUrl, 'https://ainize.ai/agents/rickkim-1/.well-known/agent-card.json');
  assert.equal(rick.image, 'https://ainspace.example/production/sprites/rick.png');
  assert.equal(rick.ainspaceUrl, 'https://ainspace.example/?village=uncommon-village&at=12,25&from=soulfiction');
  assert.deepEqual(m.ainspace.villages.map((v) => [v.slug, v.kind, v.residents]), [['uncommon-village', 'hall', 2], ['uncommon-opencall', 'hall', 1], ['parkjuhong', 'studio', 1]]);
  assert.equal(m.place.lat, 37.513237); assert.match(m.soulfiction.url, /soulfiction-app\.ainetwork\.xyz\/\?portal=seoul-uncommon-gallery/);
  assert.equal(m.generatedAt, 1000);
  assert.ok(!JSON.stringify(m).includes('creator'), 'nothing but what a visitor of the village sees');
});

test('a village knows the real building it is, and a link can name a spot', () => {
  assert.equal(placeOfVillage('uncommon-sound')?.id, 'uncommon-gallery');
  assert.equal(placeOfVillage('happy-village'), null); assert.equal(placeOfVillage(null), null);
  assert.deepEqual(parseAt('12,-7'), { x: 12, y: -7 });
  for (const bad of ['', '12', '1,2,3', 'a,b', '1.5,2', '9999999,1', null]) assert.equal(parseAt(bad), null, String(bad));
});
