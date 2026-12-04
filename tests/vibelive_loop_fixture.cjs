function loopFrame(id){
 const frames=48000,wav=Buffer.alloc(44+frames*2);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(frames*2,40);for(let i=0;i<frames;i++)wav.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*220/48000)*3000),44+i*2);
 const meta=Buffer.from(JSON.stringify({src:'mac',type:'loop',id,frames,pad:0,bpm:120,beats:2,at:'beat'})),head=Buffer.alloc(8);head.write('VLS1');head.writeUInt32BE(meta.length,4);return Buffer.concat([head,meta,wav]);
}
module.exports={loopFrame};
