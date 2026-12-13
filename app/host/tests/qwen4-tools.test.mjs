import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQwen4PromptOps, createQwen4ToolParser, parseQwen4ToolCallBody, qwen4RenderToolCalls, qwen4ToolsBlock } from '../server/qwen4-status.mjs';

const IM_START = 248045, IM_END = 248046, NL = 198;

test('qwen4 tools: tools block matches the model template format', () => {
  const block = qwen4ToolsBlock([
    { type: 'function', function: { name: 'get_weather', description: 'Get weather', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } },
  ]);
  assert.equal(block, [
    '# Tools',
    '',
    'You may call one or more functions to assist with the user query.',
    '',
    'You are provided with function signatures within <tools></tools> XML tags:',
    '<tools>',
    '{"type":"function","function":{"name":"get_weather","description":"Get weather","parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}}}',
    '</tools>',
    '',
    'If you choose to call a function, use exactly this format:',
    '<tool_call>',
    '<function={function-name}>',
    '<parameter={parameter-name}>',
    '{parameter-value}',
    '</parameter>',
    '</function>',
    '</tool_call>',
  ].join('\n'));
});

test('qwen4 tools: bare function specs are wrapped; empty tools yield no block', () => {
  assert.match(qwen4ToolsBlock([{ name: 'ping', parameters: { type: 'object' } }]), /^\# Tools\n[\s\S]*\n\{"type":"function","function":\{"name":"ping"/);
  assert.equal(qwen4ToolsBlock([]), '');
  assert.equal(qwen4ToolsBlock(undefined), '');
  assert.equal(qwen4ToolsBlock(null), '');
  assert.equal(qwen4ToolsBlock([{ nope: 1 }]), '');
});

test('qwen4 tools: history tool calls render as XML function blocks', () => {
  const xml = qwen4RenderToolCalls([
    { id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris","units":"celsius","days":3}' } },
  ]);
  assert.equal(xml, '<tool_call>\n<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n<parameter=units>\ncelsius\n</parameter>\n<parameter=days>\n3\n</parameter>\n</function>\n</tool_call>');
  // Object arguments and the flat {name, arguments} shape render the same way.
  assert.equal(
    qwen4RenderToolCalls([{ name: 'ping', arguments: { msg: 'hi' } }]),
    '<tool_call>\n<function=ping>\n<parameter=msg>\nhi\n</parameter>\n</function>\n</tool_call>',
  );
  assert.equal(qwen4RenderToolCalls([]), '');
  assert.equal(qwen4RenderToolCalls(undefined), '');
});

test('qwen4 tools: XML tool-call bodies parse back to name + typed arguments', () => {
  assert.deepEqual(
    parseQwen4ToolCallBody('<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n<parameter=days>\n3\n</parameter>\n<parameter=metric>\ntrue\n</parameter>\n<parameter=opts>\n{"a":1}\n</parameter>\n</function>'),
    { name: 'get_weather', arguments: { city: 'Paris', days: 3, metric: true, opts: { a: 1 } } },
  );
  // JSON-style bodies (some models ignore the XML form) still parse.
  assert.deepEqual(parseQwen4ToolCallBody('{"name":"ping","arguments":{"x":1}}'), { name: 'ping', arguments: { x: 1 } });
  assert.deepEqual(parseQwen4ToolCallBody('{"name":"ping","arguments":"{\\"x\\":1}"}'), { name: 'ping', arguments: { x: 1 } });
  assert.equal(parseQwen4ToolCallBody('not a tool call'), null);
  assert.equal(parseQwen4ToolCallBody(''), null);
  assert.equal(parseQwen4ToolCallBody(null), null);
});

test('qwen4 tools: streaming parser strips think, splits blocks across chunks', () => {
  const texts = [], calls = [];
  const p = createQwen4ToolParser({ onText: (t) => texts.push(t), onToolCall: (c) => calls.push(c), startInThink: true });
  p.push('still reasoning</thi');
  p.push('nk>Let me check. <tool_');
  p.push('call>\n<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n</function>\n</tool_call>');
  p.flush();
  assert.equal(texts.join(''), 'Let me check. ');
  assert.deepEqual(calls, [{ name: 'get_weather', arguments: { city: 'Paris' } }]);
});

test('qwen4 tools: parser handles back-to-back calls and text after calls', () => {
  const texts = [], calls = [];
  const p = createQwen4ToolParser({ onText: (t) => texts.push(t), onToolCall: (c) => calls.push(c) });
  p.push('<tool_call>\n<function=a>\n</function>\n</tool_call><tool_call>\n<function=b>\n<parameter=x>\n1\n</parameter>\n</function>\n</tool_call>done');
  p.flush();
  assert.deepEqual(calls, [{ name: 'a', arguments: {} }, { name: 'b', arguments: { x: 1 } }]);
  assert.equal(texts.join(''), 'done');
});

test('qwen4 tools: think spans mid-text are suppressed; unterminated tool call flushes as text', () => {
  const texts = [], calls = [];
  const p = createQwen4ToolParser({ onText: (t) => texts.push(t), onToolCall: (c) => calls.push(c) });
  p.push('hi <think>secret</think>there');
  p.push('<tool_call>\n<function=broken>\n<parameter=x>\n1\n');
  p.flush();
  assert.equal(texts.join(''), 'hi there<tool_call>\n<function=broken>\n<parameter=x>\n1\n');
  assert.deepEqual(calls, []);
});

test('qwen4 prompt: legacy no-tools ops are unchanged', () => {
  const ops = buildQwen4PromptOps([
    { role: 'system', content: 'Be terse.' },
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Hi there' },
    { role: 'weird', content: 'x' },
  ]);
  assert.deepEqual(ops, [
    { id: IM_START }, { text: 'system\nBe terse.' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'user\nHello' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'assistant\nHi there' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'user\nx' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'assistant\n' },
  ]);
});

test('qwen4 prompt: tools mode renders header, tool results and assistant calls per template', () => {
  const tools = [{ type: 'function', function: { name: 'get_weather', description: 'd', parameters: { type: 'object' } } }];
  const ops = buildQwen4PromptOps([
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: [{ type: 'text', text: 'Weather?' }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }] },
    { role: 'tool', tool_call_id: 'call_1', content: 'sunny' },
  ], { tools });
  assert.deepEqual(ops, [
    { id: IM_START }, { text: `system\nReasoning effort is set to high.\n\n${qwen4ToolsBlock(tools)}` }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'system\nYou are helpful.' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'user\nWeather?' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'assistant\n<think></think><tool_call>\n<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n</function>\n</tool_call>' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'tool\nsunny\n' }, { id: IM_END }, { id: NL },
    { id: IM_START }, { text: 'assistant\n<think>' },
  ]);
});
