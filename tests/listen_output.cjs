// Export the actual samples produced by the existing meter's playback node.
// All byte conversion and disk I/O happens after the measurement window.
const fs = require('node:fs');
const path = require('node:path');

async function saveOutput(page, entry, reading) {
  const dir = process.env.LISTEN_DIR;
  const meta = await page.evaluate(() => {
    const c = window.listenOutput;
    return c && {channels:c.channels.length, frames:c.frames, gaps:c.gaps};
  });
  if (!meta || meta.frames !== reading.frames) throw Error('Output length does not match the meter');
  fs.mkdirSync(dir, {recursive:true});
  for (let channel=0; channel<meta.channels; channel++) {
    const fd = fs.openSync(path.join(dir, 'ch'+channel+'.f32le'), 'w');
    try {
      for (let offset=0; offset<reading.frames*4; offset+=196608) {
        const encoded = await page.evaluate(({channel,offset}) => {
          const a = new Uint8Array(window.listenOutput.channels[channel].buffer);
          const stop = Math.min(offset+196608,window.listenOutput.frames*4);
          let text = '';
          for (let i=offset; i<stop; i+=8192) text += String.fromCharCode(...a.subarray(i,Math.min(i+8192,stop)));
          return btoa(text);
        }, {channel,offset});
        fs.writeFileSync(fd, Buffer.from(encoded,'base64'));
      }
    } finally { fs.closeSync(fd); }
  }
  if (meta.gaps.reduce((sum,[a,b])=>sum+b-a,0)!==reading.missing) throw Error('Gap map does not match the meter');
  fs.writeFileSync(path.join(dir,'capture.json'),JSON.stringify({...entry,...reading,...meta}));
}
module.exports = {saveOutput};
