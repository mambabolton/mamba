import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeRecognizer } from '../src/recognize.mjs';

const reply = (output, stop_reason = 'end_turn') => {
  const sent = [];
  const recognize = claudeRecognizer('test-key', {
    maxRetries: 0,
    fetch: async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason, content: [{ type: 'text', text: JSON.stringify(output) }], usage: {} });
    },
  });
  return { recognize, sent };
};
const good = { screen: 'ig_story', account: ' some.fan ', own_story_label: false, confident: true, mentions: ['@Demo.Artist'], hashtags: ['＃新專輯Live'], posted: '3 小時' };

test('送出照片並整理辨識結果', async () => {
  const { recognize, sent } = reply(good);
  assert.deepEqual(await recognize('AAAA'), { screen: 'ig_story', account: 'some.fan', ownStory: false, confident: true, mentions: ['demo.artist'], hashtags: ['新專輯live'], posted: '3 小時' });
  assert.equal(sent[0].messages[0].content[0].source.data, 'AAAA');
});

test('拒答、截斷或格式不符時視為失敗，不當成有效帳號', async () => {
  await assert.rejects(reply(good, 'refusal').recognize('A'), /no_usable_output/);
  await assert.rejects(reply(good, 'schema_enforcement_failed').recognize('A'), /no_usable_output/);
  await assert.rejects(reply({ account: 'some.fan' }).recognize('A'), /unexpected_output/);
});
