// Z-fighting probe: paste into the game page (or page.evaluate it). Finds coplanar overlapping
// surfaces (two faces within 4 mm, facing the same way) in a box of the world: only where they're the visible surface
// (rays from inside walls, grazing rays and pairs hidden behind the first surface don't count).
// Usage: zprobe(x0, x1, z0, z1, [heights for sideways rays], topY, step) → list of "count x meshA vs meshB @points"
window.zprobe = function (x0, x1, z0, z1, ys, top, step) {
  const T = HX.THREE, rc = new T.Raycaster(), found = new Map();
  const meshes = []; HX.scene.traverse(o => { if (o.isMesh && o.visible && !o.isInstancedMesh) meshes.push(o); });
  const id = (o) => { const mat = Array.isArray(o.material) ? o.material[0] : o.material; return (o.name || o.geometry.type.replace('Geometry', '')) + '#' + (mat.color ? mat.color.getHexString() : '') + (mat.map ? '+map' : '') + ' t' + Math.round((o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3); };
  const J = () => (Math.random() - 0.5) * 0.3;   // jitter: rays exactly on a quad's diagonal count the same face twice
  // a ray that starts inside a wall sees the backs of what's pressed against it: nobody can look from there
  const solid = (p) => HX.boxes.some((b) => !b.camOnly && p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1 && p.y > (b.y0 || 0) && p.y < b.y1);
  const probe = (o, d) => {
    if (d.y === 0 && solid(o)) return;
    rc.set(o, d); rc.far = 60; const hits = rc.intersectObjects(meshes, false);
    // only the surface you'd see (the first hit) can flicker: pairs further along are behind it
    for (let i = 0; i + 1 < hits.length && i < 1; i++) {
      const a = hits[i], b = hits[i + 1]; if (b.distance - a.distance > 0.004) continue;
      const na = a.face.normal.clone().transformDirection(a.object.matrixWorld), nb = b.face.normal.clone().transformDirection(b.object.matrixWorld);
      if (na.dot(nb) < 0.99) continue;
      if (Math.abs(na.dot(d)) < 0.5) continue;   // a ray grazing along a surface isn't a view anyone has (edge artifacts)
      const k = id(a.object) + ' vs ' + id(b.object); const e = found.get(k) || { n: 0, at: [] }; e.n++;
      if (e.at.length < 3) e.at.push(a.point.toArray().map(v => v.toFixed(2)).join(',')); found.set(k, e);
    }
  };
  const D = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(v => new T.Vector3(...v)), DN = new T.Vector3(0, -1, 0);
  step = step || 0.7;
  for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) {
    probe(new T.Vector3(x + J(), top, z + J()), DN);
    for (const y of ys || []) probe(new T.Vector3(x + J(), y + J(), z + J()), D[(Math.random() * 4) | 0]);
  }
  return [...found.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([k, v]) => v.n + 'x ' + k + ' @' + v.at.join(' | '));
};
// e.g. zprobe(-98, -82, 76, 88, [0.6, 1.6, 2.6], 3.1)   the house
//      zprobe(78, 102, -42, -22, [0.6, 1.6, 3, 5], 6)    the bank
//      zprobe(-134, 134, -134, 134, [1, 4], 30, 4)        the city (slow: do it in quarters)
