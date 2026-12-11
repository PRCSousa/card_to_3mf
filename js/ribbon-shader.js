/**
 * Scroll-Reactive Diagonal Caustic Silk Ribbon — Standalone Vanilla WebGL Shader
 * Zero dependencies, pure WebGL1/GLSL ES 1.00.
 *
 * Mounts as a fixed full-viewport background canvas (#ribbon-canvas) that glides,
 * twists, and softens smoothly as the user scrolls — eliminating any hard break
 * between the ribbon and page content.
 *
 * Key tweakable controls (also bound as GLSL uniforms):
 *   - CONFIG.colorOrange     : Vermilion ribbon RGB (0..1), default #FF4D1A
 *   - CONFIG.colorViolet     : Electric violet ribbon RGB (0..1), default #7B3FE4
 *   - CONFIG.cycleSeconds    : Seamless idle loop period in seconds (default 12.0)
 *   - CONFIG.creaseSharpness : Crisp edge width of each caustic ridge (smaller = sharper)
 *   - CONFIG.softFalloff     : Diffusion decay rate on the misty side (smaller = wider veil)
 *   - CONFIG.homeOpacity     : Base optical density on the homepage (tuned for text contrast)
 *   - CONFIG.ambientOpacity  : Restrained optical density on inner pages (Projects, Blog)
 *   - CONFIG.angleDeg        : Diagonal ribbon axis in degrees (bottom-left to top-right)
 */
(function () {
  "use strict";

  var CONFIG = {
    colorOrange: [1.0, 0.302, 0.102],    // #FF4D1A
    colorViolet: [0.482, 0.247, 0.894],  // #7B3FE4
    cycleSeconds: 12.0,
    creaseSharpness: 0.0085,             // Razor-crisp optical silk crease width
    softFalloff: 4.4,                    // Smooth misty gradient decay that stays airy
    homeOpacity: 0.72,                   // Balanced top density for immediate CV readability
    ambientOpacity: 0.38,                // Subtle ambient silk presence on inner pages
    angleDeg: 39.0,                      // Diagonal axis (~40 deg bottom-left to top-right)
    maxDpr: 2,
    staticTime: 1.85                     // Sculptural frame used for prefers-reduced-motion
  };

  var VERTEX_SHADER_SRC = [
    "attribute vec2 a_position;",
    "void main() {",
    "  gl_Position = vec4(a_position, 0.0, 1.0);",
    "}"
  ].join("\n");

  var FRAGMENT_SHADER_SRC = [
    "precision highp float;",
    "",
    "uniform vec2  u_resolution;",
    "uniform float u_time;",
    "uniform float u_scroll;",
    "uniform float u_ambient;",
    "uniform float u_dark;",
    "uniform vec3  u_colorOrange;",
    "uniform vec3  u_colorViolet;",
    "uniform float u_cycleSeconds;",
    "uniform float u_creaseSharpness;",
    "uniform float u_softFalloff;",
    "uniform float u_opacity;",
    "uniform float u_angle;",
    "",
    "const float TWO_PI = 6.28318530718;",
    "",
    "// Sub-pixel triangular dither to prevent 8-bit banding on wide white/dark fades",
    "float ditherNoise(vec2 fragCoord) {",
    "  float n = fract(sin(dot(fragCoord, vec2(12.9898, 78.233))) * 43758.5453);",
    "  return (n - 0.5) / 255.0;",
    "}",
    "",
    "// Asymmetric optical caustic ribbon profile:",
    "//   d > 0 : razor-sharp outer crease/ridge edge",
    "//   d <= 0: wide, misty, ethereal veil decaying smoothly into pure background",
    "vec2 causticRibbon(float d, float sharpness, float falloff, float billow) {",
    "  float sharpEdge = smoothstep(sharpness, -0.002, d);",
    "  float innerDist = max(-d, 0.0);",
    "  float mistyTail = exp(-pow(innerDist * falloff, 1.18)) * (0.88 + 0.12 * billow);",
    "  float creaseWidth = max(sharpness * 1.05, 0.0065);",
    "  float ridge = exp(-pow((d + creaseWidth * 0.25) / creaseWidth, 2.0));",
    "  return vec2(sharpEdge * mistyTail, ridge * sharpEdge);",
    "}",
    "",
    "void main() {",
    "  vec2 uv = gl_FragCoord.xy / u_resolution;",
    "  float aspect = u_resolution.x / max(u_resolution.y, 1.0);",
    "  float s = clamp(u_scroll, 0.0, 1.0);",
    "",
    "  // Responsive coordinate normalization (desktop & mobile)",
    "  vec2 p = uv - 0.5;",
    "  if (aspect >= 1.0) {",
    "    p.x *= mix(1.0, aspect, 0.78);",
    "  } else {",
    "    p.y /= mix(1.0, aspect, 0.55);",
    "    p *= 1.12;",
    "  }",
    "",
    "  // Scroll-incorporated ribbon trajectory:",
    "  //   Home (u_ambient=0): anchors across the upper-right / intro band at scroll=0,",
    "  //   then sweeps smoothly down-left across the viewport as you scroll through CV sections.",
    "  //   Inner pages (u_ambient=1): stays tucked along the right margin and glides subtly with scroll.",
    "  vec2 homeOffset = vec2(",
    "    mix(0.18, -0.14, smoothstep(0.0, 1.0, s)) + 0.09 * sin(s * 3.14159),",
    "    mix(0.22, -0.18, s)",
    "  );",
    "  vec2 ambientOffset = vec2(",
    "    0.34 - 0.10 * sin(s * 3.14159),",
    "    mix(0.24, -0.18, s)",
    "  );",
    "  // Keep centered horizontally on narrow portrait screens",
    "  float narrowFactor = smoothstep(1.05, 0.65, aspect);",
    "  vec2 offset = mix(homeOffset, ambientOffset, u_ambient);",
    "  offset.x *= mix(1.0, 0.25, narrowFactor);",
    "  p -= offset;",
    "",
    "  // Subtle rotational unfurl coupled to scroll progress",
    "  float angle = u_angle - s * 0.28 + u_ambient * 0.08;",
    "  float ca = cos(angle);",
    "  float sa = sin(angle);",
    "  float u =  p.x * ca + p.y * sa;",
    "  float v = -p.x * sa + p.y * ca;",
    "",
    "  // Seamless time loop + smooth scroll-driven phase roll",
    "  float phase = TWO_PI * fract(u_time / max(u_cycleSeconds, 0.1)) + s * 2.15;",
    "",
    "  // Organic domain warp along the diagonal axis",
    "  float uWarpV = u + 0.050 * sin(u * 2.2 - phase + 0.4) + 0.020 * cos(v * 2.9 + phase);",
    "  float uWarpO = u + 0.050 * cos(u * 2.0 + phase - 0.7) + 0.020 * sin(v * 2.7 - phase);",
    "",
    "  // Ribbons gently open up slightly as you scroll so CV prose stays ultra-legible",
    "  float spread = mix(0.185, 0.235, s);",
    "",
    "  // --- VIOLET RIBBON (Upper-left razor-sharp crease diffusing down-right) ---",
    "  float breatheV = 0.015 * sin(phase + 0.3);",
    "  float ridgeV = spread + breatheV",
    "    + 0.062 * sin(uWarpV * 2.10 - phase + 0.45)",
    "    + 0.026 * cos(uWarpV * 3.60 + 2.0 * phase - 0.85)",
    "    + 0.012 * sin(uWarpV * 5.20 - phase + 1.80);",
    "  float dRidgeVdu =",
    "      0.062 * 2.10 * cos(uWarpV * 2.10 - phase + 0.45)",
    "    - 0.026 * 3.60 * sin(uWarpV * 3.60 + 2.0 * phase - 0.85)",
    "    + 0.012 * 5.20 * cos(uWarpV * 5.20 - phase + 1.80);",
    "  float dV = (v - ridgeV) * inversesqrt(1.0 + dRidgeVdu * dRidgeVdu);",
    "",
    "  float ridgeV2 = ridgeV + 0.065 + 0.026 * sin(u * 2.8 + phase - 0.5);",
    "  float dV2 = (v - ridgeV2) * 0.92;",
    "",
    "  // --- VERMILION ORANGE RIBBON (Lower-right razor-sharp crease diffusing up-left) ---",
    "  float breatheO = 0.015 * cos(phase - 0.4);",
    "  float ridgeO = -spread + breatheO",
    "    + 0.070 * sin(uWarpO * 1.95 + phase + 2.45)",
    "    + 0.028 * cos(uWarpO * 3.45 - 2.0 * phase + 0.60)",
    "    + 0.012 * sin(uWarpO * 4.95 + phase - 1.00);",
    "  float dRidgeOdu =",
    "      0.070 * 1.95 * cos(uWarpO * 1.95 + phase + 2.45)",
    "    - 0.028 * 3.45 * sin(uWarpO * 3.45 - 2.0 * phase + 0.60)",
    "    + 0.012 * 4.95 * cos(uWarpO * 4.95 + phase - 1.00);",
    "  float dO = (ridgeO - v) * inversesqrt(1.0 + dRidgeOdu * dRidgeOdu);",
    "",
    "  float ridgeO2 = ridgeO - 0.055 + 0.022 * cos(u * 2.6 - phase + 0.4);",
    "  float dO2 = (ridgeO2 - v) * 0.92;",
    "",
    "  // Smooth longitudinal tapers so the ribbon dissolves organically into pure canvas",
    "  float envV  = smoothstep(0.60, 0.06, abs(u + 0.05)) * smoothstep(0.46, 0.14, abs(v - 0.04));",
    "  float envV2 = smoothstep(0.40, 0.05, abs(u + 0.20)) * smoothstep(0.38, 0.14, abs(v - 0.18));",
    "  float envO  = smoothstep(0.66, 0.08, abs(u - 0.05)) * smoothstep(0.46, 0.14, abs(v + 0.04));",
    "  float envO2 = smoothstep(0.44, 0.06, abs(u - 0.12)) * smoothstep(0.38, 0.14, abs(v + 0.19));",
    "",
    "  float sharpV = u_creaseSharpness * mix(2.5, 1.0, smoothstep(0.54, 0.16, abs(u + 0.05)));",
    "  float sharpO = u_creaseSharpness * mix(2.4, 1.0, smoothstep(0.60, 0.18, abs(u - 0.05)));",
    "",
    "  float billowV = 0.5 + 0.5 * sin(u * 4.0 - v * 4.8 - phase);",
    "  float billowO = 0.5 + 0.5 * cos(u * 3.6 + v * 4.6 + phase);",
    "",
    "  vec2 profV  = causticRibbon(dV, sharpV, u_softFalloff, billowV);",
    "  vec2 profV2 = causticRibbon(dV2, sharpV * 5.0, u_softFalloff * 1.5, billowV);",
    "  vec2 profO  = causticRibbon(dO, sharpO, u_softFalloff * 0.94, billowO);",
    "  vec2 profO2 = causticRibbon(dO2, sharpO * 5.5, u_softFalloff * 1.6, billowO);",
    "",
    "  // Keep opposing outer white space clean",
    "  float insideO = smoothstep(0.14, -0.04, dO);",
    "  float insideV = smoothstep(0.14, -0.04, dV);",
    "",
    "  // Gentle viewport edge fade so ribbon never clips harshly against browser borders",
    "  vec2 edgeDist = min(uv, 1.0 - uv);",
    "  float edgeMask = smoothstep(0.0, 0.08, edgeDist.x) * smoothstep(0.0, 0.12, edgeDist.y);",
    "",
    "  float vBody  = (profV.x * envV * insideO + profV2.x * envV2 * 0.18) * edgeMask;",
    "  float vRidge = profV.y * envV * edgeMask;",
    "  float oBody  = (profO.x * envO * insideV + profO2.x * envO2 * 0.16) * edgeMask;",
    "  float oRidge = profO.y * envO * edgeMask;",
    "",
    "  // Soften intensity gracefully as you scroll down into dense reading sections",
    "  float scrollEase = mix(1.0, 0.58, smoothstep(0.05, 0.65, s));",
    "  float effOpacity = u_opacity * mix(scrollEase, mix(1.0, 0.80, s), u_ambient);",
    "",
    "  float vDen = clamp((vBody * 0.88 + vRidge * 0.42) * effOpacity, 0.0, 1.25);",
    "  float oDen = clamp((oBody * 0.90 + oRidge * 0.44) * effOpacity, 0.0, 1.25);",
    "",
    "  // --- LIGHT MODE COMPOSITING (Airy luminous silk over pure #FFFFFF) ---",
    "  vec3 white = vec3(1.0);",
    "  vec3 orangeLayer = mix(white, u_colorOrange, 1.0 - exp(-oDen * 1.12));",
    "  vec3 violetLayer = mix(white, u_colorViolet, 1.0 - exp(-vDen * 1.12));",
    "  vec3 lightCol = orangeLayer * violetLayer;",
    "",
    "  float overlap = clamp(oDen * vDen * 1.65, 0.0, 1.0);",
    "  vec3 magentaCore = vec3(0.88, 0.22, 0.58);",
    "  lightCol = mix(lightCol, magentaCore, overlap * 0.58);",
    "",
    "  lightCol = mix(lightCol, u_colorViolet * 0.90, clamp(vRidge * 0.32 * effOpacity, 0.0, 0.34));",
    "  lightCol = mix(lightCol, u_colorOrange * 0.98, clamp(oRidge * 0.34 * effOpacity, 0.0, 0.36));",
    "",
    "  // --- DARK MODE COMPOSITING (Luminous optical caustics over stark #0B0B0D) ---",
    "  vec3 darkBg = vec3(0.0431, 0.0431, 0.0510);",
    "  vec3 darkEmit =",
    "      u_colorOrange * (oBody * 0.56 + oRidge * 0.50)",
    "    + u_colorViolet * (vBody * 0.62 + vRidge * 0.54)",
    "    + vec3(0.95, 0.20, 0.60) * (overlap * 0.44);",
    "  vec3 darkCol = darkBg + (1.0 - exp(-darkEmit * 1.22)) * 0.72 * effOpacity;",
    "",
    "  vec3 color = mix(lightCol, darkCol, u_dark);",
    "",
    "  float totalDen = clamp(vDen + oDen, 0.0, 1.0);",
    "  float activeMask = smoothstep(0.001, 0.012, totalDen);",
    "  color = clamp(color + ditherNoise(gl_FragCoord.xy) * activeMask, 0.0, 1.0);",
    "",
    "  gl_FragColor = vec4(color, 1.0);",
    "}"
  ].join("\n");

  function compileShader(gl, type, source) {
    var shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn("[ribbon-shader] Shader compile error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(gl, vertSrc, fragSrc) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;

    var program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("[ribbon-shader] Program link error:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  function getScrollProgress() {
    var doc = document.documentElement;
    var maxScroll = Math.max(doc.scrollHeight - window.innerHeight, 1);
    var y = window.scrollY || window.pageYOffset || 0;
    return Math.max(0, Math.min(1, y / maxScroll));
  }

  function initRibbonShader() {
    var canvas = document.getElementById("ribbon-canvas");
    if (!canvas) return;

    var isAmbient = canvas.getAttribute("data-ribbon-mode") === "ambient";

    function activateFallback() {
      canvas.hidden = true;
      document.body.classList.add("ribbon--fallback");
    }

    var contextOptions = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "default"
    };

    var gl =
      canvas.getContext("webgl", contextOptions) ||
      canvas.getContext("experimental-webgl", contextOptions);

    if (!gl) {
      activateFallback();
      return;
    }

    var program = createProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    if (!program) {
      activateFallback();
      return;
    }

    // Full-screen triangle
    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW
    );

    gl.useProgram(program);
    var posLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    var uniforms = {
      resolution: gl.getUniformLocation(program, "u_resolution"),
      time: gl.getUniformLocation(program, "u_time"),
      scroll: gl.getUniformLocation(program, "u_scroll"),
      ambient: gl.getUniformLocation(program, "u_ambient"),
      dark: gl.getUniformLocation(program, "u_dark"),
      colorOrange: gl.getUniformLocation(program, "u_colorOrange"),
      colorViolet: gl.getUniformLocation(program, "u_colorViolet"),
      cycleSeconds: gl.getUniformLocation(program, "u_cycleSeconds"),
      creaseSharpness: gl.getUniformLocation(program, "u_creaseSharpness"),
      softFalloff: gl.getUniformLocation(program, "u_softFalloff"),
      opacity: gl.getUniformLocation(program, "u_opacity"),
      angle: gl.getUniformLocation(program, "u_angle")
    };

    gl.uniform3fv(uniforms.colorOrange, CONFIG.colorOrange);
    gl.uniform3fv(uniforms.colorViolet, CONFIG.colorViolet);
    gl.uniform1f(uniforms.cycleSeconds, CONFIG.cycleSeconds);
    gl.uniform1f(uniforms.creaseSharpness, CONFIG.creaseSharpness);
    gl.uniform1f(uniforms.softFalloff, CONFIG.softFalloff);
    gl.uniform1f(uniforms.opacity, isAmbient ? CONFIG.ambientOpacity : CONFIG.homeOpacity);
    gl.uniform1f(uniforms.ambient, isAmbient ? 1.0 : 0.0);
    gl.uniform1f(uniforms.angle, (CONFIG.angleDeg * Math.PI) / 180.0);

    var reducedMotionQuery = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
    var prefersReducedMotion = Boolean(reducedMotionQuery && reducedMotionQuery.matches);

    var isTabVisible = !document.hidden;
    var rafId = null;
    var elapsedSec = prefersReducedMotion ? CONFIG.staticTime : 0;
    var lastTimestamp = null;

    var targetScroll = prefersReducedMotion ? 0 : getScrollProgress();
    var currentScroll = targetScroll;

    function getTargetDark() {
      var attr = document.documentElement.getAttribute("data-theme");
      if (attr === "dark") return 1.0;
      if (attr === "light") return 0.0;
      return window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
        ? 1.0
        : 0.0;
    }

    var currentDark = getTargetDark();
    var targetDark = currentDark;

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr);
      var width = Math.max(1, Math.round(window.innerWidth * dpr));
      var height = Math.max(1, Math.round(window.innerHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    }

    function renderFrame(timeSec) {
      gl.uniform1f(uniforms.time, timeSec);
      gl.uniform1f(uniforms.scroll, currentScroll);
      gl.uniform1f(uniforms.dark, currentDark);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTimestamp = null;
    }

    function tick(now) {
      rafId = null;
      if (!isTabVisible) {
        lastTimestamp = null;
        return;
      }

      if (lastTimestamp === null) {
        lastTimestamp = now;
      }
      var dt = Math.min((now - lastTimestamp) * 0.001, 0.1);
      lastTimestamp = now;

      if (!prefersReducedMotion) {
        elapsedSec = (elapsedSec + dt) % CONFIG.cycleSeconds;
        // Liquid damped scroll interpolation
        currentScroll += (targetScroll - currentScroll) * Math.min(1.0, dt * 6.5);
      }

      var darkDelta = targetDark - currentDark;
      if (Math.abs(darkDelta) > 0.001 && !prefersReducedMotion) {
        currentDark += darkDelta * Math.min(1.0, dt * 8.0);
      } else {
        currentDark = targetDark;
      }

      renderFrame(prefersReducedMotion ? CONFIG.staticTime : elapsedSec);

      if (!prefersReducedMotion || Math.abs(targetDark - currentDark) > 0.001) {
        rafId = requestAnimationFrame(tick);
      }
    }

    function startOrRenderOnce() {
      if (!isTabVisible) {
        stopLoop();
        return;
      }
      if (prefersReducedMotion) {
        stopLoop();
        currentDark = targetDark;
        currentScroll = 0;
        renderFrame(CONFIG.staticTime);
        return;
      }
      if (rafId === null) {
        lastTimestamp = null;
        rafId = requestAnimationFrame(tick);
      }
    }

    window.addEventListener(
      "scroll",
      function () {
        if (!prefersReducedMotion) {
          targetScroll = getScrollProgress();
        }
      },
      { passive: true }
    );

    window.addEventListener("resize", function () {
      resize();
      if (!prefersReducedMotion) {
        targetScroll = getScrollProgress();
      } else {
        renderFrame(CONFIG.staticTime);
      }
    });

    document.addEventListener("visibilitychange", function () {
      isTabVisible = !document.hidden;
      startOrRenderOnce();
    });

    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", function (event) {
        prefersReducedMotion = event.matches;
        startOrRenderOnce();
      });
    }

    if (typeof MutationObserver !== "undefined") {
      var themeObserver = new MutationObserver(function () {
        targetDark = getTargetDark();
        if (prefersReducedMotion) {
          currentDark = targetDark;
          renderFrame(CONFIG.staticTime);
        } else {
          startOrRenderOnce();
        }
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"]
      });
    }

    canvas.addEventListener("webglcontextlost", function (event) {
      event.preventDefault();
      stopLoop();
      activateFallback();
    });

    resize();
    startOrRenderOnce();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initRibbonShader);
  } else {
    initRibbonShader();
  }
})();
