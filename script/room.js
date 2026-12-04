"use strict";
const { RenderingAudioContext } = require("../src");
const IDX = [0, 10, 20, 30, 40, 50, 100, 130, 140, 160, 180, 199, 229];
function taps(pairs) {
  const a = new Float32Array(200);
  pairs.forEach(([i, v]) => { a[i] = v; });
  return a;
}
const IR_L = taps([[0, 0.5], [10, -0.25], [100, 0.125], [140, 0.0625], [199, -0.03125]]);
const IR_B = taps([[0, 0.25], [50, 0.25], [180, -0.125]]);
const IR_R = taps([[0, 0.25], [20, -0.125], [160, 0.0625]]);
function render(build) {
  const ctx = new RenderingAudioContext({ sampleRate: 3000, numberOfChannels: 2, blockSize: 128 });
  const src = ctx.createBufferSource();
  const conv = ctx.createConvolver();
  build(ctx, src, conv);
  src.connect(conv);
  conv.connect(ctx.destination);
  src.start(0);
  ctx.processTo(0.1);
  return ctx.exportAsAudioData();
}
function click(ctx, second) {
  const buf = ctx.createBuffer(1, second ? 64 : 16, ctx.sampleRate);
  buf.getChannelData(0)[0] = 1;
  if (second) buf.getChannelData(0)[30] = 0.5;
  return buf;
}
function room(ctx, channels, left, right) {
  const buf = ctx.createBuffer(channels, 200, ctx.sampleRate);
  buf.getChannelData(0).set(left);
  if (channels === 2) buf.getChannelData(1).set(right);
  return buf;
}
function line(label, data, ch) {
  const arr = data.channelData[ch];
  process.stdout.write(label + " " + IDX.map((i) => arr[i]).join(" ") + "\n");
}
const dry = render((ctx, src) => { src.buffer = click(ctx, false); });
line("干声左", dry, 0);
line("干声右", dry, 1);
const one = render((ctx, src, conv) => {
  src.buffer = click(ctx, false);
  conv.buffer = room(ctx, 1, IR_L, IR_L);
  conv.normalize = false;
});
line("单掌左", one, 0);
line("单掌右", one, 1);
const flat = render((ctx, src, conv) => {
  src.buffer = click(ctx, false);
  conv.buffer = room(ctx, 1, IR_L, IR_L);
  conv.normalize = true;
});
line("单掌拉平左", flat, 0);
const two = render((ctx, src, conv) => {
  src.buffer = click(ctx, true);
  conv.buffer = room(ctx, 1, IR_L, IR_L);
  conv.normalize = false;
});
line("两掌左", two, 0);
const wall = render((ctx, src, conv) => {
  src.buffer = click(ctx, false);
  conv.buffer = room(ctx, 2, IR_L, IR_R);
  conv.normalize = false;
});
line("右墙左", wall, 0);
line("右墙右", wall, 1);
const other = render((ctx, src, conv) => {
  src.buffer = click(ctx, false);
  conv.buffer = room(ctx, 1, IR_B, IR_B);
  conv.normalize = true;
});
line("另一间拉平左", other, 0);
