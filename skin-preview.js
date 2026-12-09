/* ============================================================
   SKIN-PREVIEW.JS
   ------------------------------------------------------------
   A little CSS-3D skin viewer (no WebGL, no canvas readback of
   the skin): builds the head / body / arms / legs out of boxes
   and paints each face with the right slice of the skin PNG.

   Adapted from the viewer used on the Skins page so the
   Customize popup shows the same kind of model.

   SkinPreview.render(sceneEl, rootEl, imageOrNull, opts)
     - imageOrNull = a loaded <img> of the skin, or null for the
       flat grey "no skin yet" placeholder.
     - opts.slim = true renders the Alex (3px arm) proportions.
   ============================================================ */

const SkinPreview = (function () {
  const SCALE = 7;           // screen px per skin pixel
  const DEFAULT_Y = 24;      // starting rotation (degrees)
  const DEFAULT_X = 6;

  // pixel rectangles [x, y, w, h] for each face of a skin box (64x64 space)
  function regions(u, v, w, h, d) {
    return {
      top:    [u + d,     v,     w, d],
      bottom: [u + d + w, v,     w, d],
      right:  [u,         v + d, d, h],
      front:  [u + d,     v + d, w, h],
      left:   [u + d + w, v + d, d, h],
      back:   [u + 2 * d + w, v + d, w, h]
    };
  }

  function makeBox(ctx, w, h, d, u, v, sc, off, mirror) {
    const S = ctx.S;
    const T = S * sc;
    const W = w * T, H = h * T, D = d * T;
    const m = !!mirror;

    const box = document.createElement('div');
    box.className = 'sp-box';
    box.style.width = W + 'px';
    box.style.height = H + 'px';
    box.style.left = (-W / 2) + 'px';
    box.style.top = (-H / 2 - off * S) + 'px';

    const r = regions(u, v, w, h, d);

    const add = (reg, fw, fh, tf, fx, fy, shade) => {
      const face = document.createElement('div');
      face.className = 'sp-face';
      face.style.width = fw + 'px';
      face.style.height = fh + 'px';
      face.style.left = ((W - fw) / 2) + 'px';
      face.style.top = ((H - fh) / 2) + 'px';
      face.style.transform = tf;

      const tex = document.createElement('div');
      tex.className = 'sp-tex';
      if (ctx.bg) {
        tex.style.backgroundImage = ctx.bg;
        tex.style.backgroundSize = (64 * T) + 'px ' + (64 * T * ctx.ratio) + 'px';
        tex.style.backgroundPosition = (-reg[0] * T) + 'px ' + (-reg[1] * T) + 'px';
      } else {
        tex.style.background = shade || '#3d434d';
      }
      if (fx || fy) tex.style.transform = 'scale(' + (fx ? -1 : 1) + ',' + (fy ? -1 : 1) + ')';

      face.appendChild(tex);
      box.appendChild(face);
    };

    add(r.front,  W, H, 'translateZ(' + (D / 2) + 'px)', m, 0, '#4a515c');
    add(r.back,   W, H, 'rotateY(180deg) translateZ(' + (D / 2) + 'px)', m, 0, '#383e47');
    add(m ? r.right : r.left, D, H, 'rotateY(90deg) translateZ(' + (W / 2) + 'px)', m, 0, '#414853');
    add(m ? r.left : r.right, D, H, 'rotateY(-90deg) translateZ(' + (W / 2) + 'px)', m, 0, '#3d434d');
    add(r.top,    W, D, 'rotateX(90deg) translateZ(' + (H / 2) + 'px)', m, 0, '#565e6a');
    add(r.bottom, W, D, 'rotateX(-90deg) translateZ(' + (H / 2) + 'px)', m, 1, '#2f343c');

    return box;
  }

  function buildModel(root, img, slimModel) {
    root.innerHTML = '';

    const S = SCALE;
    const legacy = img ? img.height < img.width : false;  // 64x32 skins: no overlays
    const slim = !!slimModel;
    const aw = slim ? 3 : 4;                              // arm width in skin px
    const ctx = {
      S: S,
      bg: img ? 'url("' + img.src + '")' : null,
      ratio: img ? img.height / img.width : 1
    };

    const B = (w, h, d, u, v, sc, off, mirror) => makeBox(ctx, w, h, d, u, v, sc, off, mirror);

    const piv = (x, y, boxes) => {
      const p = document.createElement('div');
      p.className = 'sp-piv';
      p.style.transform = 'translate3d(' + (x * S) + 'px,' + (-(y - 16) * S) + 'px,0)';
      boxes.forEach(b => p.appendChild(b));
      root.appendChild(p);
    };

    piv(0, 24, img
      ? [B(8, 8, 8, 0, 0, 1, 4), B(8, 8, 8, 32, 0, 1.12, 4)]
      : [B(8, 8, 8, 0, 0, 1, 4)]);

    piv(0, 18, img
      ? [B(8, 12, 4, 16, 16, 1, 0), B(8, 12, 4, 16, 32, 1.06, 0)]
      : [B(8, 12, 4, 16, 16, 1, 0)]);

    piv(-(4 + aw / 2), 22, legacy || !img
      ? [B(aw, 12, 4, 40, 16, 1, -4)]
      : [B(aw, 12, 4, 40, 16, 1, -4), B(aw, 12, 4, 40, 32, 1.06, -4)]);

    piv(4 + aw / 2, 22, legacy || !img
      ? [B(aw, 12, 4, 40, 16, 1, -4, true)]
      : [B(aw, 12, 4, 32, 48, 1, -4), B(aw, 12, 4, 48, 48, 1.06, -4)]);

    piv(-2, 12, legacy || !img
      ? [B(4, 12, 4, 0, 16, 1, -6)]
      : [B(4, 12, 4, 0, 16, 1, -6), B(4, 12, 4, 0, 32, 1.06, -6)]);

    piv(2, 12, legacy || !img
      ? [B(4, 12, 4, 0, 16, 1, -6, true)]
      : [B(4, 12, 4, 16, 48, 1, -6), B(4, 12, 4, 0, 48, 1.06, -6)]);
  }

  function attachDrag(scene, root) {
    if (scene.dataset.spBound === '1') return;
    scene.dataset.spBound = '1';

    let rotY = DEFAULT_Y;
    let rotX = DEFAULT_X;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const apply = () => {
      root.style.transform = 'rotateX(' + rotX + 'deg) rotateY(' + rotY + 'deg)';
    };

    scene.addEventListener('pointerdown', e => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      try { scene.setPointerCapture(e.pointerId); } catch (err) {}
    });
    scene.addEventListener('pointermove', e => {
      if (!dragging) return;
      rotY += (e.clientX - lastX) * 0.6;
      rotX -= (e.clientY - lastY) * 0.35;
      rotX = Math.max(-25, Math.min(40, rotX));
      lastX = e.clientX;
      lastY = e.clientY;
      apply();
    });
    const stop = () => { dragging = false; };
    scene.addEventListener('pointerup', stop);
    scene.addEventListener('pointercancel', stop);
    scene.addEventListener('pointerleave', stop);

    apply();
  }

  return {
    render(scene, root, img, opts) {
      if (!scene || !root) return;
      root.style.transform = 'rotateX(' + DEFAULT_X + 'deg) rotateY(' + DEFAULT_Y + 'deg)';
      buildModel(root, img || null, !!(opts && opts.slim));
      attachDrag(scene, root);
    }
  };
})();
