// Original procedural plate armour. Bake rigid parts together so each suit
// costs one draw plus the caster's articulated sword arm.
import * as T from "three";

function armour() {
  const positions = [],
    normals = [],
    colors = [];
  function part(g, color, x, y, z, sx, sy, sz, tilt = 0, roll = 0) {
    const c = new T.Color(color);
    g.scale(sx, sy, sz).rotateX(tilt).rotateZ(roll).translate(x, y, z);
    const { position: p, normal: n } = g.attributes;
    for (let i = 0; i < (g.index?.count ?? p.count); i++) {
      const j = g.index ? g.index.getX(i) : i;
      positions.push(p.getX(j), p.getY(j), p.getZ(j));
      normals.push(n.getX(j), n.getY(j), n.getZ(j));
      colors.push(c.r, c.g, c.b);
    }
    g.dispose();
  }
  // Open-ended tapered cylinders avoid flat horizontal caps that catch overhead light and bloom white.
  const plate = (taper, ...args) => part(new T.CylinderGeometry(1, taper, 1, 10, 1, true), ...args);
  const dome = (...args) => part(new T.SphereGeometry(1, 12, 8), ...args);
  const gem = (...args) => part(new T.OctahedronGeometry(), ...args);
  function finish(roughness = 0.46, metalness = 0.48, rimColor = "vec3(.11,.16,.28)") {
    const g = new T.BufferGeometry();
    for (const [key, array] of Object.entries({ position: positions, normal: normals, color: colors }))
      g.setAttribute(key, new T.Float32BufferAttribute(array, 3));
    const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float edge=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.2);
        outgoingLight+=edge*${rimColor}+max(vColor.rgb-1.,0.);
        #include <opaque_fragment>`,
      );
    };
    return new T.Mesh(g, mat);
  }
  return { plate, dome, gem, part, finish };
}

export function combatant(caster = false) {
  const { plate, dome, gem, part, finish } = armour();
  // Dark brushed gunmetal knights (no loud cyan stripes) vs deep-navy cloaked mage with muted gold trim.
  const steel = caster ? 0x262a42 : 0x4b5364,
    steelLight = caster ? 0x353c5e : 0x626c82,
    trim = caster ? 0x8798ab : 0x363d4d,
    joint = caster ? 0x151828 : 0x181b25,
    darkVisor = 0x090b12;
  const navy = 0x1b213a,
    navyFold = 0x273052,
    glow = caster ? new T.Color(1.1, 1.4, 1.65) : new T.Color(0.32, 0.38, 0.52);

  // Core torso / waist (clean armored silhouette without repetitive horizontal stripes).
  plate(0.86, joint, 0, 0.94, 0, 0.178, 0.52, 0.132);
  plate(0.92, steel, 0, 0.89, 0, 0.196, 0.145, 0.156);
  plate(0.96, steel, 0, 1.03, 0, 0.214, 0.12, 0.168);
  plate(0.7, steel, 0, 1.248, 0, 0.295, 0.33, 0.192);
  dome(steelLight, 0, 1.275, 0.055, 0.255, 0.17, 0.155);
  plate(0.88, trim, 0, 1.402, 0, 0.242, 0.036, 0.172);
  plate(0.9, joint, 0, 1.45, 0, 0.125, 0.135, 0.118);
  if (caster) {
    gem(trim, 0, 1.32, 0.19, 0.052, 0.072, 0.024);
  } else {
    // Subtle raised center breastplate ridge catching cool/warm specular light.
    gem(steelLight, 0, 1.27, 0.188, 0.068, 0.138, 0.04);
  }

  for (const s of [-1, 1]) {
    // Legs with sculpted tassets and kneecaps.
    plate(0.76, joint, s * 0.152, 0.655, 0, 0.128, 0.39, 0.126, 0.06, s * 0.14);
    plate(0.78, steel, s * 0.188, 0.295, 0.004, 0.112, 0.38, 0.118, -0.07, s * 0.07);
    gem(steelLight, s * 0.176, 0.49, 0.088, 0.095, 0.12, 0.075);
    plate(1.1, joint, s * 0.205, 0.09, 0.048, 0.1, 0.17, 0.165);
    dome(steel, s * 0.205, 0.092, 0.138, 0.112, 0.076, 0.11);
    // Belt tasset plates.
    if (!caster) plate(0.84, steel, s * 0.205, 0.78, 0.03, 0.09, 0.16, 0.065, -0.14, -s * 0.22);

    if (!caster || s === 1) {
      plate(0.86, joint, s * 0.348, 1.095, 0, 0.096, 0.385, 0.096, -0.1, s * 0.18);
      plate(0.76, steel, s * 0.376, 0.858, 0.08, 0.106, 0.275, 0.106, -0.45, -s * 0.1);
      plate(1, trim, s * 0.376, 0.935, 0.045, 0.104, 0.024, 0.104, -0.45);
      dome(joint, s * 0.362, 0.695, 0.17, 0.08, 0.102, 0.096);
    }
    // Cleaner, sculpted pauldrons.
    dome(steelLight, s * 0.312, 1.32, 0, 0.148, 0.145, 0.178);
    plate(1.12, steel, s * 0.326, 1.292, 0, 0.136, 0.105, 0.158, 0, -s * 0.26);
  }

  if (caster) {
    // Rich fluted dark-navy cloak with scalloped hem and subtle antique-gold border trim.
    const cape = new T.PlaneGeometry(2, 1, 36, 10);
    const cloth = cape.attributes.position;
    for (let i = 0; i < cloth.count; i++) {
      const f = cloth.getX(i),
        t = 0.5 - cloth.getY(i);
      const hem = 0.19 + 0.14 * Math.abs(f) + 0.085 * Math.cos(9 * f);
      cloth.setXYZ(
        i,
        f * (0.24 + t * 0.29),
        1.48 - t * (1.48 - hem),
        0.165 + 0.42 * t * t + 0.062 * Math.sin(13 * f) * (0.35 + t),
      );
    }
    cape.computeVertexNormals();
    part(cape.rotateY(Math.PI), navyFold, 0, 0, 0, 1, 1, 1);

    // Shoulder mantle drape over the upper cloak.
    const mantle = new T.PlaneGeometry(2, 1, 20, 4);
    const mpos = mantle.attributes.position;
    for (let i = 0; i < mpos.count; i++) {
      const f = mpos.getX(i),
        t = 0.5 - mpos.getY(i);
      mpos.setXYZ(
        i,
        f * (0.28 + t * 0.18),
        1.49 - t * (0.32 + 0.06 * Math.abs(f)),
        0.17 + 0.15 * t + 0.045 * Math.cos(4 * f) * t,
      );
    }
    mantle.computeVertexNormals();
    part(mantle.rotateY(Math.PI), navy, 0, 0, 0, 1, 1, 1);

    for (const s of [-1, 1]) {
      // Silver outer cloak edge trim.
      plate(0.95, trim, s * 0.375, 0.89, -0.345, 0.012, 1.24, 0.02, 0.31, s * 0.22);
      gem(trim, s * 0.135, 1.29, -0.245, 0.155, 0.024, 0.036, 0, s * 0.46);
    }
    gem(trim, 0, 1.205, -0.258, 0.04, 0.092, 0.02);
    // Deep rounded hooded cowl.
    plate(1.58, navy, 0, 1.565, -0.05, 0.176, 0.25, 0.176);
    dome(navy, 0, 1.69, -0.035, 0.212, 0.232, 0.228);
    dome(navyFold, 0, 1.8, -0.08, 0.16, 0.145, 0.22);
    dome(darkVisor, 0, 1.655, 0.112, 0.156, 0.172, 0.105);
    for (const s of [-1, 1]) gem(trim, s * 0.095, 1.755, 0.192, 0.104, 0.018, 0.026, 0, -s * 0.4);
  } else {
    // Sleek rounded knight helm with recessed dark T-visor slit (no loud neon bar or flat white caps).
    dome(steelLight, 0, 1.665, 0, 0.168, 0.2, 0.18);
    dome(steel, 0, 1.615, 0.024, 0.168, 0.145, 0.168);
    gem(steelLight, 0, 1.75, 0.02, 0.03, 0.095, 0.185);
    // Narrow dark visor cross slit.
    part(new T.BoxGeometry(1, 1, 1), darkVisor, 0, 1.655, 0.168, 0.18, 0.022, 0.045);
    part(new T.BoxGeometry(1, 1, 1), darkVisor, 0, 1.615, 0.174, 0.024, 0.085, 0.042);
    gem(steel, 0, 1.565, 0.184, 0.062, 0.088, 0.036);
  }

  const root = new T.Group();
  root.add(finish(caster ? 0.58 : 0.46, caster ? 0.3 : 0.48, caster ? "vec3(.13,.16,.34)" : "vec3(.11,.16,.28)"));
  if (caster) {
    const arm = armour();
    arm.plate(0.86, joint, 0, -0.17, 0, 0.082, 0.36, 0.086);
    arm.plate(0.74, steel, 0, -0.43, 0, 0.094, 0.25, 0.098);
    arm.plate(1, trim, 0, -0.525, 0, 0.082, 0.028, 0.084);
    arm.dome(joint, 0, -0.615, 0, 0.088, 0.098, 0.086);
    // Sleek star-blade sword with sculpted crossguard & bright crystalline core.
    arm.plate(1, trim, 0, -0.77, 0, 0.028, 0.34, 0.03);
    arm.gem(0xaab8dc, 0, -0.82, 0, 0.21, 0.044, 0.058);
    arm.gem(glow, 0, -1.32, 0, 0.052, 0.56, 0.026);
    arm.gem(new T.Color(2.4, 2.6, 2.8), 0, -1.3, 0.014, 0.019, 0.52, 0.015);
    const pivot = arm.finish(0.32, 0.76, "vec3(.18,.22,.46)");
    pivot.position.set(-0.32, 1.3, 0);
    root.add(pivot);
    root.tip = () => pivot.localToWorld(new T.Vector3(0, -1.88, 0));
    root.aim = (charge) => {
      pivot.rotation.x = -1.24 - charge * 0.85;
    };
  }
  return root;
}
