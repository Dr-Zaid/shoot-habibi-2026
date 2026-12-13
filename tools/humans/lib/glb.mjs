/** Writes the meshes to one small .glb: 16-bit positions, 8-bit normals and weights, meshopt packing. No skeleton node: the
 * game builds its own bones from src/motion/skeleton.ts, and the file only says which bone each weight is for. */
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

export async function writeGlb(path, meshes, extras) {
  await MeshoptEncoder.ready;
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('human').setExtras(extras);
  doc.getRoot().setDefaultScene(scene);
  for (const [name, m] of Object.entries(meshes)) {
    const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const prim = doc.createPrimitive()
      .setIndices(acc('SCALAR', m.pos.length / 3 > 65535 ? Uint32Array.from(m.idx) : Uint16Array.from(m.idx)))
      .setAttribute('POSITION', acc('VEC3', Float32Array.from(m.pos)))
      .setAttribute('NORMAL', acc('VEC3', Float32Array.from(m.nrm)))
      // glTF pictures start at the top left
      .setAttribute('TEXCOORD_0', acc('VEC2', Float32Array.from(m.uv, (v, i) => (i % 2 ? 1 - v : v))))
      .setAttribute('JOINTS_0', acc('VEC4', Uint8Array.from(m.si)))
      .setAttribute('WEIGHTS_0', acc('VEC4', Float32Array.from(m.sw)));
    if (m.col) prim.setAttribute('COLOR_0', acc('VEC3', Float32Array.from(m.col)));
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  }
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }), quantize({ quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 14, quantizeColor: 8, quantizeWeight: 8 }));
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  await io.write(path, doc);
}
