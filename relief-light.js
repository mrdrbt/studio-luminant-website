/* ─── RELIEF LIGHT — a real relief heightmap lit by a moving raking light (WebGL2) ───
 *
 * Markup (the poster <img> is the LCP element and the fallback; the canvas only fades in over it):
 *   <figure class="relief-light" data-relief-light="assets/relief/080-hero/" data-input="auto">
 *     <img class="relief-light__poster" src=".../poster-1680.jpg" srcset="... 840w, ... 1680w" sizes="..." alt="...">
 *   </figure>
 * The folder holds manifest.json + textures written by tools/relief_bake.py; the shading constants come
 * from the manifest, so the first frame matches the poster.
 *
 * Inputs (data-input):
 *   pointer  the light follows the cursor; after 3 s without movement it drifts in a slow idle arc
 *   scroll   the element's progress through the viewport is the sun: azimuth 150° → 30°, elevation
 *            rising then falling (dawn → noon → dusk). An element already on screen at load (a hero)
 *            starts at the poster's light and only sets as the page scrolls, so nothing jumps.
 *   auto     pointer on a fine hover pointer, scroll everywhere else (default)
 * data-scroll-for="<selector>" measures the scroll progress on that element instead: a relief in a sticky
 * stage does not move, so it takes its sun from the section scrolling past it.
 *
 * Never runs under prefers-reduced-motion or without WebGL2 (the poster stays). Sleeps when settled,
 * off-screen or in a hidden tab. Exposes window.ReliefLight.mount(el) and el.reliefLight (state, for QA);
 * el.reliefLight.hold(true) also sleeps it while a page hides it some other way (a crossfaded layer).
 * Deferred start (2026-10-28, mobile PageSpeed): init() mounts nothing at load. It starts on the first input
 * (scroll or touch; pointer move on a fine pointer) or once the page has loaded and gone idle, on every device
 * since 2026-11-23. A hero on screen in scroll mode drifts in the idle arc until the first scroll.
 * The shader compiles off the main thread where KHR_parallel_shader_compile exists. mount(el) is immediate.
 */
(function () {
  'use strict';

  var DEG = Math.PI / 180;
  var CFG = {
    azLeft: 160, azRight: 20,          // pointer x → azimuth (light always from above: relief never reads inverted)
    elMin: 8, elMax: 25,               // pointer y → elevation (top = higher)
    sunAz: [150, 30], sunEl: [9, 22],  // scroll: azimuth sweep, elevation low → high → low
    idleDelayMs: 3000, idleArcS: 24, idleAz: [30, 150], idleEl: [12, 20], idleElPeriodS: 37,
    springW: 6,                        // critically damped, ~1 s settle
    depthScale: 1
  };
  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var FINE = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  var VS = '#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';

  var FS = [
    '#version 300 es',
    'precision highp float;',
    'uniform sampler2D uNormal;  // RGB tangent-space normal, +Y up',
    'uniform sampler2D uHeight;  // R = relief 0..1, G = albedo variation (0.5 = neutral)',
    'uniform vec2 uRes, uPanelPx, uPanelSize, uPanelMm, uDir;',
    'uniform vec3 uL, uAlbedo;',
    'uniform float uBaseMm, uReliefMm;',
    'uniform float uTanEl, uTanPen, uExposure, uDepth, uStrength, uStepPow;',
    'uniform float uAmbient, uBounce, uShoulder, uSpec, uSpecPow, uAlbedoVar;',
    'uniform int uSteps, uField;  // uField = 1: the relief repeats across the whole canvas (no wall)',
    '// area-light key: uCols azimuth columns (a march each), uRows elevations per column (shared fetch); 0 cols = single ray.',
    '// The samples are the cells of a uLSz rectangle at uLP; uJit moves each pixel\'s samples inside their cells by interleaved gradient noise.',
    'uniform int uCols, uRows, uJit;',
    'uniform vec3 uLP, uLF;',
    'uniform vec2 uLE, uLSz;',
    'uniform float uMinTan, uAa, uBlurW;',
    '// uPass 0: one pass. 1: the shadow term alone into uShadow. 2: shading with the 3 x 3 tent of uShadow ([w,1-2w,w] each way).',
    'uniform int uPass;',
    'uniform sampler2D uShadow;',
    'out vec4 outColor;',
    'float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))));}',
    'bool onPanel(vec2 q){return q.x>=0.0&&q.y>=0.0&&q.x<=1.0&&q.y<=1.0;}',
    'void main(){',
    '  vec2 fc=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);',
    '  vec2 uv=(fc-uPanelPx)/uPanelSize;',
    '  bool field=uField==1;',
    '  bool inside=field||onPanel(uv);',
    '  float relief=uReliefMm*uDepth;',
    '  vec3 N=vec3(0.0,0.0,1.0); float h0=0.0, av=0.0;',
    '  if(inside){',
    '    vec3 nt=texture(uNormal,uv).xyz*2.0-1.0;',
    '    N=normalize(vec3(uDepth*nt.xy/max(nt.z,0.05),1.0));',
    '    vec2 hv=textureLod(uHeight,uv,0.0).rg;',
    '    h0=uBaseMm+hv.r*relief; av=hv.g*2.0-1.0;',
    '  }',
    '  // soft self + cast shadow: march toward the light only over the stretch that crosses the panel',
    '  float s=1.0;',
    '  float bias=relief*(1.5/255.0);  // 1.5 steps of the 8-bit height: a neighbour one step higher is not a blocker (acne on the tallest forms)',
    '  if(uPass==2){',
    '    ivec2 ip=ivec2(gl_FragCoord.xy), hi=textureSize(uShadow,0)-1;',
    '    float acc=0.0;',
    '    for(int dy=-1;dy<=1;dy++) for(int dx=-1;dx<=1;dx++)',
    '      acc+=texelFetch(uShadow,clamp(ip+ivec2(dx,dy),ivec2(0),hi),0).r*(dx==0?1.0-2.0*uBlurW:uBlurW)*(dy==0?1.0-2.0*uBlurW:uBlurW);',
    '    s=acc;',
    '  } else if(uCols>0){',
    '    float acc=0.0;',
    '    vec2 px=floor(gl_FragCoord.xy);',
    '    float n1=uJit>0?ign(px):0.5, n2=uJit>0?ign(px.yx):0.5;',
    '    for(int c=0;c<4;c++){',
    '      if(c>=uCols) break;',
    '      float u=((float(c)+(uJit>0?fract(n1+float(c)*0.7548776662):0.5))/float(uCols)-0.5)*uLSz.x;',
    '      vec2 dxy=uLP.xy+u*uLE;',
    '      vec2 dc=vec2(dxy.x,-dxy.y)/max(length(dxy),1e-6)/uPanelMm;',
    '      vec4 te=vec4(1.0); float tmn=1e9;',
    '      for(int j=0;j<4;j++){',
    '        if(j>=uRows) break;',
    '        float v=((float(j)+(uJit>0?fract(n2+float(j+4*c)*0.5698402910):0.5))/float(uRows)-0.5)*uLSz.y;',
    '        vec3 d=vec3(dxy,uLP.z)+v*uLF;',
    '        te[j]=max(d.z/max(length(d.xy),1e-6),uMinTan); tmn=min(tmn,te[j]);',
    '      }',
    '      float tMaxC=max((uBaseMm+relief-h0)/max(tmn,0.05),1e-3);',
    '      vec2 invc=1.0/(abs(dc)+1e-12)*sign(dc+1e-12);',
    '      vec2 tac=(vec2(0.0)-uv)*invc, tbc=(vec2(1.0)-uv)*invc;',
    '      vec2 tnc=min(tac,tbc), tfc=max(tac,tbc);',
    '      float tInC=field?0.0:max(max(tnc.x,tnc.y),0.0), tEndC=field?tMaxC:min(min(tfc.x,tfc.y),tMaxC);',
    '      vec4 v=vec4(1.0,uRows>1?1.0:0.0,uRows>2?1.0:0.0,uRows>3?1.0:0.0);',
    '      if(tInC<tEndC){',
    '        float fs=float(uSteps);',
    '        for(int i=0;i<64;i++){',
    '          if(i>=uSteps) break;',
    '          float t=tInC+(tEndC-tInC)*pow((float(i)+1.0)/fs,uStepPow);',
    '          vec2 q=uv+dc*t;',
    '          if(!field&&!onPanel(q)) continue;',
    '          float hs=uBaseMm+textureLod(uHeight,q,0.0).r*relief;',
    '          v=min(v,(h0+t*te-hs+bias)/(t*uAa*te));',
    '          if(max(max(v.x,v.y),max(v.z,v.w))<=0.0) break;',
    '        }',
    '      }',
    '      v=clamp(v,0.0,1.0);',
    '      acc+=v.x+v.y+v.z+v.w;',
    '    }',
    '    s=acc/float(uCols*uRows);',
    '    if(uPass==1){ outColor=vec4(s,0.0,0.0,1.0); return; }',
    '  } else {',
    '  vec2 d=vec2(uDir.x,-uDir.y)/uPanelMm;',
    '  float tMax=max((uBaseMm+relief-h0)/max(uTanEl-uTanPen,0.3*uTanEl),1e-3);  // to where the penumbra ends',
    '  vec2 inv=1.0/(abs(d)+1e-12)*sign(d+1e-12);',
    '  vec2 ta=(vec2(0.0)-uv)*inv, tb=(vec2(1.0)-uv)*inv;',
    '  vec2 tn=min(ta,tb), tf=max(ta,tb);',
    '  float tIn=field?0.0:max(max(tn.x,tn.y),0.0), tEnd=field?tMax:min(min(tf.x,tf.y),tMax);',
    '  if(tIn<tEnd){',
    '    float fs=float(uSteps);',
    '    for(int i=0;i<64;i++){',
    '      if(i>=uSteps) break;',
    '      float t=tIn+(tEnd-tIn)*pow((float(i)+1.0)/fs,uStepPow);',
    '      vec2 q=uv+d*t;',
    '      if(!field&&!onPanel(q)) continue;',
    '      float hs=uBaseMm+textureLod(uHeight,q,0.0).r*relief;',
    '      s=min(s,(h0+t*uTanEl-hs+bias)/(t*uTanPen));',
    '      if(s<=0.0) break;',
    '    }',
    '  }',
    '  s=clamp(s,0.0,1.0); s=s*s*(3.0-2.0*s);',
    '  }',
    '  float sh=1.0-uStrength*(1.0-s);',
    '  float ndl=max(dot(N,uL),0.0);',
    '  vec3 H=normalize(uL+vec3(0.0,0.0,1.0));',
    '  float spec=uSpec*pow(max(dot(N,H),0.0),uSpecPow);',
    '  float x=uExposure*(uAmbient+uBounce*(1.0-N.z)+sh*(ndl+spec));',
    '  float k=uShoulder;',
    '  float y=x<k?x:k+(1.0-k)*(1.0-exp(-(x-k)/(1.0-k)));',
    '  outColor=vec4(clamp(uAlbedo*(1.0+uAlbedoVar*av)*y,0.0,1.0),1.0);',
    '}'
  ].join('\n');

  // Area-light key (the same maths as soft_shadow() in tools/relief_bake.py): a rectangle 1.2 x 0.7 at 1.25 from the aim
  // (51 x 31 deg, the Blender key), cols x rows cells; the shader places one sample in each cell (jittered per pixel).
  // Sets the rectangle's centre uLP, its across / along axes uLE / uLF and the lowest elevation kept (minEl x el).
  function lightFrame(gl, U, az, el, S) {
    var ce = Math.cos(el), se = Math.sin(el), D = 1.25;
    gl.uniform3f(U.uLP, D * ce * Math.cos(az), D * ce * Math.sin(az), D * se);
    gl.uniform2f(U.uLE, -Math.sin(az), Math.cos(az));
    gl.uniform3f(U.uLF, -se * Math.cos(az), -se * Math.sin(az), ce);
    gl.uniform1f(U.uMinTan, Math.tan(S.shadowMinEl * el));
  }

  function clamp01(v) { return Math.min(1, Math.max(0, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('relief-light: could not load ' + url)); };
      img.src = url;
    });
  }

  function texture(gl, img, unit, mips, wrap) {
    var tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); // data, not colour
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    return tex;
  }

  // Resolves {p, U}. Reading LINK_STATUS blocks the main thread until the driver has compiled, so with
  // KHR_parallel_shader_compile it polls COMPLETION_STATUS_KHR on a short timer (not rAF, which stops in a
  // background page) and reads the status only then.
  function program(gl) {
    var ext = gl.getExtension('KHR_parallel_shader_compile');
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    }
    var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
    var p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    function finish() {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p));
      }
      var U = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) {
        var name = gl.getActiveUniform(p, i).name;
        U[name] = gl.getUniformLocation(p, name);
      }
      return { p: p, U: U };
    }
    if (!ext) return Promise.resolve().then(finish);
    return new Promise(function (resolve, reject) {
      (function poll() {
        if (gl.isContextLost()) { reject(new Error('relief-light: context lost while compiling')); return; }
        if (!gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) { setTimeout(poll, 16); return; }
        try { resolve(finish()); } catch (err) { reject(err); }
      })();
    });
  }

  function mount(el) {
    if (REDUCED || el.reliefLight) return null;
    var base = el.getAttribute('data-relief-light') || '';
    if (base && base.slice(-1) !== '/') base += '/';
    var poster = el.querySelector('.relief-light__poster');
    if (!poster) return null;
    var input = el.getAttribute('data-input') || 'auto';
    var scrollSel = el.getAttribute('data-scroll-for'), scrollEl = (scrollSel && document.querySelector(scrollSel)) || el;
    var mode = input === 'auto' ? (FINE ? 'pointer' : 'scroll') : input;

    var canvas = document.createElement('canvas');
    canvas.className = 'relief-light__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    var gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return null;
    el.appendChild(canvas);

    var state = {
      mode: mode, ready: false, frames: 0, idle: false,
      light: { az: 125, el: 16, vAz: 0, vEl: 0, tAz: 125, tEl: 16 }
    };
    el.reliefLight = state;
    state.hold = function (h) { held = !!h; if (!held) wake(); };

    var M, prog, running = false, visible = false, held = false, dirty = true, lastT = 0, lastPointer = -Infinity;
    var idleT0 = 0, azPhase = 0, elPhase = 0, idleTimer = 0;
    var drawn = { az: NaN, el: NaN };
    var panel = { x: 0, y: 0, w: 1, h: 1 };
    var steps = FINE ? 40 : 24;
    var soft = null, shadowFbo = null, shadowTex = null, shadowW = 0, shadowH = 0;
    var maxDpr = FINE ? 1.5 : 1.25;

    function layout() {
      var dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      var c = canvas.getBoundingClientRect();
      var w = Math.max(1, Math.round(c.width * dpr)), h = Math.max(1, Math.round(c.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      var p = poster.getBoundingClientRect();
      var sx = w / Math.max(1, c.width);
      if (M.layout === 'field') {
        panel.x = (p.left - c.left) * sx;
        panel.y = (p.top - c.top) * sx;
        panel.w = p.width / M.fieldTiles[0] * sx;
        panel.h = p.height / M.fieldTiles[1] * sx;
      } else {
        var pw = M.panelWmm + 2 * M.marginMm, ph = M.panelHmm + 2 * M.marginMm;
        panel.x = (p.left + p.width * M.marginMm / pw - c.left) * sx;
        panel.y = (p.top + p.height * M.marginMm / ph - c.top) * sx;
        panel.w = p.width * M.panelWmm / pw * sx;
        panel.h = p.height * M.panelHmm / ph * sx;
      }
      dirty = true;
    }

    function draw() {
      var S = M.shade, U = prog.U, L = state.light;
      var az = L.az * DEG, elv = L.el * DEG, ce = Math.cos(elv);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform2f(U.uPanelPx, panel.x, panel.y);
      gl.uniform2f(U.uPanelSize, panel.w, panel.h);
      gl.uniform2f(U.uDir, Math.cos(az), Math.sin(az));
      gl.uniform3f(U.uL, ce * Math.cos(az), ce * Math.sin(az), Math.sin(elv));
      gl.uniform1f(U.uTanEl, Math.tan(elv));
      gl.uniform1f(U.uTanPen, S.penumbraFrac ? S.penumbraFrac * Math.tan(elv) : Math.tan(S.penumbraDeg * DEG));  // edge blur = a fixed fraction of the shadow length at any light
      gl.uniform1f(U.uExposure, S.flatLevel / (S.ambient + Math.sin(elv)));
      if (soft) lightFrame(gl, U, az, elv, S);
      var bw = soft && S.shadowBlur ? S.shadowBlur : 0;   // the tent's weight: shadowBlur, in canvas pixels
      gl.uniform1f(U.uBlurW, bw);
      if (soft && bw > 0) {
        // two passes: the shadow term into a canvas-sized texture, then the shading with its blurred read
        if (shadowW !== canvas.width || shadowH !== canvas.height) {
          if (!shadowTex) { shadowTex = gl.createTexture(); shadowFbo = gl.createFramebuffer(); }
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, shadowTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
          shadowW = canvas.width; shadowH = canvas.height;
        }
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, null);   // not sampled while it is the render target (a feedback loop fails the draw)
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
        gl.uniform1i(U.uPass, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.uniform1i(U.uPass, 2);
      } else gl.uniform1i(U.uPass, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawn.az = L.az; drawn.el = L.el; dirty = false; state.frames++;
    }

    function setStatic() {
      var S = M.shade, U = prog.U;
      gl.useProgram(prog.p);
      gl.uniform1i(U.uNormal, 0);
      gl.uniform1i(U.uHeight, 1);
      gl.uniform2f(U.uPanelMm, M.panelWmm, M.panelHmm);
      gl.uniform1i(U.uField, M.layout === 'field' ? 1 : 0);
      gl.uniform1f(U.uBaseMm, M.baseMm);
      gl.uniform1f(U.uReliefMm, M.reliefMm);
      gl.uniform3f(U.uAlbedo, S.albedo[0] / 255, S.albedo[1] / 255, S.albedo[2] / 255);
      gl.uniform1f(U.uDepth, CFG.depthScale);
      gl.uniform1f(U.uStrength, S.shadowStrength);
      gl.uniform1f(U.uStepPow, S.stepPow);
      gl.uniform1f(U.uAmbient, S.ambient);
      gl.uniform1f(U.uBounce, S.bounce);
      gl.uniform1f(U.uShoulder, S.shoulder);
      gl.uniform1f(U.uSpec, S.spec);
      gl.uniform1f(U.uSpecPow, S.specPow);
      gl.uniform1f(U.uAlbedoVar, S.albedoVar);
      // area-light shadow when the manifest carries it (shadowCols); the steps are per column, 2/3 of them on touch devices
      soft = S.shadowCols > 0 ? S : null;
      gl.uniform1i(U.uCols, soft ? Math.min(4, S.shadowCols) : 0);
      gl.uniform1i(U.uRows, soft ? Math.min(4, S.shadowRows) : 0);
      gl.uniform1f(U.uAa, soft ? S.shadowAa : 1);
      gl.uniform1i(U.uJit, soft && S.shadowJitter ? 1 : 0);
      gl.uniform2f(U.uLSz, 1.2 * S.lightSize, 0.7 * S.lightSize);
      gl.uniform1i(U.uShadow, 2);
      gl.uniform1i(U.uPass, 0);
      gl.uniform1i(U.uSteps, soft ? (FINE ? S.shadowSteps : Math.round(S.shadowSteps * 2 / 3)) : steps);
    }

    function scrollProgress() {
      var r = scrollEl.getBoundingClientRect(), vh = window.innerHeight;
      return clamp01((vh - r.top) / (vh + r.height));
    }

    // An element that starts below the fold gets the whole dawn → noon → dusk arc. One already on
    // screen at load (a hero) starts from the poster's light and only sets, so nothing jumps.
    var p0 = 0;
    function scrollTarget() {
      var p = scrollProgress(), L = state.light;
      if (p0 > 0) {
        var t = clamp01((p - p0) / (1 - p0));
        L.tAz = lerp(M.shade.azDefault, CFG.sunAz[1], t);
        L.tEl = lerp(M.shade.elDefault, CFG.sunEl[0], t);
      } else {
        L.tAz = lerp(CFG.sunAz[0], CFG.sunAz[1], p);
        L.tEl = lerp(CFG.sunEl[0], CFG.sunEl[1], Math.sin(Math.PI * p));
      }
    }

    function enterIdle(now) {
      var L = state.light, a = CFG.idleAz, e = CFG.idleEl;
      state.idle = true; idleT0 = now;
      azPhase = Math.acos(Math.max(-1, Math.min(1, (L.az - (a[0] + a[1]) / 2) / ((a[1] - a[0]) / 2))));
      elPhase = Math.asin(Math.max(-1, Math.min(1, (L.el - (e[0] + e[1]) / 2) / ((e[1] - e[0]) / 2))));
    }

    function idleTarget(now) {
      var t = (now - idleT0) / 1000, a = CFG.idleAz, e = CFG.idleEl;
      state.light.tAz = (a[0] + a[1]) / 2 + ((a[1] - a[0]) / 2) * Math.cos(azPhase + Math.PI * t / CFG.idleArcS);
      state.light.tEl = (e[0] + e[1]) / 2 + ((e[1] - e[0]) / 2) * Math.sin(elPhase + 2 * Math.PI * t / CFG.idleElPeriodS);
    }

    function spring(x, v, target, dt) {
      var w = CFG.springW;
      v += (w * w * (target - x) - 2 * w * v) * dt;
      return [x + v * dt, v];
    }

    function tick(now) {
      if (!visible || held || !state.ready) { running = false; return; }
      var dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
      lastT = now;
      var L = state.light;
      if (mode === 'pointer' && !state.idle && now - lastPointer > CFG.idleDelayMs) enterIdle(now);
      if (state.idle) idleTarget(now);
      var a = spring(L.az, L.vAz, L.tAz, dt), e = spring(L.el, L.vEl, L.tEl, dt);
      L.az = a[0]; L.vAz = a[1]; L.el = e[0]; L.vEl = e[1];
      // 0.02° of light movement is invisible on the relief; stop drawing and sleep below that
      if (dirty || Math.abs(L.az - drawn.az) > 0.02 || Math.abs(L.el - drawn.el) > 0.01) draw();
      var settled = !state.idle && Math.abs(L.vAz) < 0.05 && Math.abs(L.vEl) < 0.05 &&
        Math.abs(L.tAz - L.az) < 0.02 && Math.abs(L.tEl - L.el) < 0.01;
      if (settled) { L.az = L.tAz; L.el = L.tEl; L.vAz = L.vEl = 0; if (Math.abs(L.az - drawn.az) > 0) draw(); running = false; return; }
      requestAnimationFrame(tick);
    }

    function wake() {
      if (running || !visible || held || !state.ready) return;
      running = true;
      lastT = performance.now();
      requestAnimationFrame(tick);
    }

    function onPointer(e) {
      if (e.pointerType === 'touch' || !visible) return;
      var r = el.getBoundingClientRect();
      lastPointer = performance.now();
      state.idle = false;
      state.light.tAz = lerp(CFG.azLeft, CFG.azRight, clamp01((e.clientX - r.left) / r.width));
      state.light.tEl = lerp(CFG.elMax, CFG.elMin, clamp01((e.clientY - r.top) / r.height));
      clearTimeout(idleTimer);
      idleTimer = setTimeout(wake, CFG.idleDelayMs + 50);
      wake();
    }

    function onScroll() { if (visible) { state.idle = false; scrollTarget(); wake(); } }

    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting && !document.hidden;
      if (visible) { if (mode === 'scroll' && M) scrollTarget(); wake(); }
    }).observe(el);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) visible = false;
      else { var r = el.getBoundingClientRect(); visible = r.bottom > 0 && r.top < window.innerHeight; wake(); }
    });
    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      state.ready = false;
      canvas.classList.remove('is-on');   // fall back to the poster
    });

    var compiled = program(gl);                   // compiles while the manifest and textures download
    fetch(base + 'manifest.json')
      .then(function (r) { if (!r.ok) throw new Error('relief-light: manifest ' + r.status); return r.json(); })
      .then(function (m) {
        M = m;
        M.panelWmm = m.panelWmm || m.panelMm;
        M.panelHmm = m.panelHmm || m.panelMm;
        M.layout = m.layout || 'panel';
        M.fieldTiles = m.fieldTiles || [1, 1];
        var dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        var pr = poster.getBoundingClientRect();
        var need = (M.layout === 'field' ? Math.max(pr.width / M.fieldTiles[0], pr.height / M.fieldTiles[1])
                                         : Math.max(pr.width, pr.height)) * dpr;   // texture keys = long side
        var sizes = Object.keys(m.textures).map(Number).sort(function (a, b) { return a - b; });
        var pick = sizes.filter(function (s) { return s >= need * 0.9; })[0] || sizes[sizes.length - 1];
        state.textures = m.textures[pick];
        state.light.az = state.light.tAz = m.shade.azDefault;
        state.light.el = state.light.tEl = m.shade.elDefault;
        return Promise.all([loadImage(base + m.textures[pick].normal), loadImage(base + m.textures[pick].height)]);
      })
      .then(function (imgs) {
        return compiled.then(function (p) { prog = p; return imgs; });
      })
      .then(function (imgs) {
        gl.bindVertexArray(gl.createVertexArray());
        texture(gl, imgs[0], 0, true, M.layout === 'field');
        texture(gl, imgs[1], 1, false, M.layout === 'field');
        setStatic();
        layout();
        draw();                                   // first frame = the poster's light
        state.ready = true;
        requestAnimationFrame(function () { canvas.classList.add('is-on'); });
        new ResizeObserver(function () { if (state.ready) { layout(); wake(); } }).observe(el);
        if (mode === 'pointer') {
          window.addEventListener('pointermove', onPointer, { passive: true });
          lastPointer = performance.now();
          idleTimer = setTimeout(wake, CFG.idleDelayMs + 50);
        } else {
          var pNow = scrollProgress();
          p0 = el.getBoundingClientRect().top < window.innerHeight && pNow < 1 ? pNow : 0;
          window.addEventListener('scroll', onScroll, { passive: true });
          scrollTarget();
          // A hero already on screen drifts in the idle arc until the first scroll, so a phone visitor who has
          // not touched the page still sees the light move (Burak 2026-11-23: ad visitors leave before scrolling).
          if (p0 > 0) enterIdle(performance.now());
        }
        wake();
        el.dispatchEvent(new CustomEvent('relieflight:ready', { detail: state }));
      })
      .catch(function (err) {
        console.warn(String(err && err.message || err) + ' — showing the poster');
        canvas.remove();
      });
    return state;
  }

  function afterPoster(el, fn) {
    var poster = el.querySelector('.relief-light__poster');
    if (!poster || poster.complete) { fn(el); return; }   // no poster: mount() bails itself; complete covers a failed load too
    var done = false;
    function go() { if (done) return; done = true; fn(el); }
    poster.addEventListener('load', go, { once: true });
    poster.addEventListener('error', go, { once: true });
  }

  function init() {
    var els = document.querySelectorAll('[data-relief-light]');
    if (!els.length || REDUCED) return;
    var started = false;
    var events = FINE ? ['pointermove', 'pointerdown', 'scroll', 'keydown'] : ['scroll', 'touchstart', 'pointerdown', 'keydown'];
    function start() {
      if (started) return;
      started = true;
      events.forEach(function (ev) { window.removeEventListener(ev, start, { passive: true }); });
      // The poster is the LCP image: mount (manifest + normal + height fetches) only once it has loaded, so the
      // textures never compete with it for bandwidth.
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        // data-mount-on-wake: an owner (process-seq.js) sets data-wake and fires relieflight:wake when the relief
        // is about to be seen, so a relief parked off-screen never fetches its textures at load.
        if (el.hasAttribute('data-mount-on-wake') && !el.hasAttribute('data-wake')) {
          el.addEventListener('relieflight:wake', function () { afterPoster(this, mount); }, { once: true });
        } else afterPoster(el, mount);
      }
    }
    events.forEach(function (ev) { window.addEventListener(ev, start, { passive: true }); });
    // Every device also starts once the page has loaded and gone idle (touch screens too since 2026-11-23),
    // so the LCP poster still paints first and nothing waits on a first touch.
    var idle = function () { (window.requestIdleCallback || function (f) { setTimeout(f, 200); })(start, { timeout: 2000 }); };
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle);
  }

  window.ReliefLight = { mount: mount, init: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
