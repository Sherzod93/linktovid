// Сборка фигур живых шахмат из KayKit (CC0): нужное оружие, 6 анимаций, сжатие meshopt.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, resample, meshopt, mergeDocuments, unpartition } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
// node build-models.mjs <папка KayKit: adv/, skel/, skelw/> <куда писать>
const K = process.argv[2] + '/', OUT = process.argv[3];
const SPEC = {
  wp: { src: 'adv/Knight', keep: ['1H_Sword', 'Round_Shield', 'Knight_Helmet'], attack: '1H_Melee_Attack_Chop' },
  wn: { src: 'adv/Rogue', keep: ['Knife', 'Knife_Offhand', 'Rogue_Cape'], attack: 'Dualwield_Melee_Attack_Stab' },
  wb: { src: 'adv/Rogue_Hooded', keep: ['1H_Crossbow', 'Rogue_Cape'], attack: '1H_Ranged_Shoot' },
  wr: { src: 'adv/Barbarian', keep: ['2H_Axe', 'Barbarian_Hat', 'Barbarian_Cape'], attack: '2H_Melee_Attack_Chop' },
  wq: { src: 'adv/Mage', keep: ['2H_Staff', 'Mage_Hat', 'Mage_Cape'], attack: 'Spellcast_Shoot' },
  wk: { src: 'adv/Knight', keep: ['2H_Sword', 'Knight_Helmet', 'Knight_Cape'], attack: '2H_Melee_Attack_Slice' },
  bp: { src: 'skel/Skeleton_Minion', add: [['handslot.r', 'Skeleton_Blade'], ['handslot.l', 'Skeleton_Shield_Small_A']], attack: '1H_Melee_Attack_Chop' },
  bn: { src: 'skel/Skeleton_Rogue', drop: ['Skeleton_Rogue_Hood'], add: [['handslot.r', 'Skeleton_Blade'], ['handslot.l', 'Skeleton_Blade']], attack: 'Dualwield_Melee_Attack_Stab' },
  bb: { src: 'skel/Skeleton_Rogue', add: [['handslot.r', 'Skeleton_Crossbow']], attack: '1H_Ranged_Shoot' },
  br: { src: 'skel/Skeleton_Warrior', add: [['handslot.r', 'Skeleton_Axe'], ['handslot.l', 'Skeleton_Shield_Large_A']], attack: '2H_Melee_Attack_Chop' },
  bq: { src: 'skel/Skeleton_Mage', add: [['handslot.r', 'Skeleton_Staff']], attack: 'Spellcast_Shoot' },
  bk: { src: 'skel/Skeleton_Warrior', add: [['handslot.r', 'Skeleton_Blade'], ['handslot.l', 'Skeleton_Shield_Large_A']], attack: '1H_Melee_Attack_Slice_Diagonal' },
};
const COMMON = ['Idle', 'Walking_A', 'Hit_A', 'Death_A', 'Cheer'];
for (const [id, s] of Object.entries(SPEC)) {
  const doc = await io.read(K + s.src + '.glb');
  const root = doc.getRoot();
  const want = new Set([...COMMON, s.attack]);
  for (const a of root.listAnimations()) if (!want.has(a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((x) => x.dispose()); a.dispose(); }
  const got = root.listAnimations().map((a) => a.getName());
  for (const w of want) if (!got.includes(w)) throw new Error(`${id}: нет анимации ${w}`);
  for (const a of root.listAnimations()) if (a.getName() === s.attack) a.setName('Attack');
  // лишние предметы: у героев — всё, чего нет в keep (тело висит на Rig), у скелетов — drop
  for (const n of root.listNodes().filter((n) => n.getMesh())) {
    const parent = n.getParentNode()?.getName();
    const prop = parent && parent !== 'Rig';
    if ((s.keep && prop && !s.keep.includes(n.getName())) || s.drop?.includes(n.getName())) n.dispose();
  }
  for (const [slot, w] of s.add ?? []) {
    const wdoc = await io.read(K + 'skelw/' + w + '.gltf');
    const map = mergeDocuments(doc, wdoc);
    const scene = map.get(wdoc.getRoot().listScenes()[0]);
    const holder = root.listNodes().find((n) => n.getName() === slot);
    for (const c of scene.listChildren()) holder.addChild(c);
    scene.dispose();
  }
  await doc.transform(unpartition(), dedup(), resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`${OUT}/${id}.glb`, doc);
  console.log(id, (fs.statSync(`${OUT}/${id}.glb`).size / 1024).toFixed(0) + ' KB');
}
