// Liquid-light-show background: oil-and-water overhead-projector look.
// Bass swells and splits the blobs, mids rotate the hue, and playback rate
// drives the flow speed and viscosity, so screwing the audio screws the picture.

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime, uBass, uMid, uHue, uVisc, uFlash;

float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){
  vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x),
                 mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                 mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=.5; } return s; }

// Pathecolor-ish stencil palette: magenta, orange, violet, teal, blood red
vec3 pal(float t){
  t = fract(t)*5.0;
  vec3 c0=vec3(1.0,0.16,0.62), c1=vec3(1.0,0.48,0.0), c2=vec3(0.36,0.12,0.66), c3=vec3(0.0,0.88,0.78), c4=vec3(0.70,0.0,0.11);
  float f=fract(t); f=f*f*(3.-2.*f);
  if(t<1.) return mix(c0,c1,f);
  if(t<2.) return mix(c1,c2,f);
  if(t<3.) return mix(c2,c3,f);
  if(t<4.) return mix(c3,c4,f);
  return mix(c4,c0,f);
}

void main(){
  vec2 uv = (gl_FragCoord.xy - .5*uRes) / min(uRes.x,uRes.y);
  float sc = mix(1.7, 0.95, uVisc);            // thicker liquid = bigger blobs
  float warp = 1.4 + uBass*1.6 + uVisc*0.8;    // bass splits blobs
  vec3 p = vec3(uv*sc, uTime*.11);
  vec2 q = vec2(fbm(p), fbm(p+vec3(5.2,1.3,2.8)));
  vec2 r = vec2(fbm(vec3(uv*sc + warp*q + vec2(1.7,9.2), uTime*.09)),
                fbm(vec3(uv*sc + warp*q + vec2(8.3,2.8), uTime*.07)));
  float f = fbm(vec3(uv*sc + (1.2+uVisc)*r, uTime*.05));

  float thr = .52 - uBass*.16;                 // bass swells the oil
  float edge = mix(.035, .012, uVisc);
  float oil = smoothstep(thr-edge, thr+edge, f);
  float dye = smoothstep(.45, .62, r.x + .15*uMid);

  vec3 base = vec3(.03,.015,.05);
  vec3 c1 = pal(uHue + q.x*.6);
  vec3 c2 = pal(uHue + .4 + r.y*.5);
  vec3 col = mix(base, c2*.55, dye);
  col = mix(col, c1, oil);
  float rim = 1. - smoothstep(0., edge*3., abs(f-thr));   // meniscus glow
  col += pal(uHue+.2) * rim * .55;
  float cell = smoothstep(.62,.75, length(q-r)*1.6);       // bubbles inside the oil
  col = mix(col, col*.35, cell*oil*.7);

  float vig = smoothstep(1.25, .25, length(uv));
  col *= vig * .82;
  col = mix(col, vec3(1.,.97,.9), uFlash);
  gl_FragColor = vec4(col,1.);
}`;

export interface LiquidInput {
  bass: number; // 0..1
  mid: number; // 0..1
  rate: number; // effective playback rate (avg of audible decks), 0 when stopped
  flash: number; // 0..1
}

export function startLiquid(canvas: HTMLCanvasElement, input: () => LiquidInput) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return { clock: () => performance.now() / 1000 };
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = (n: string) => gl.getUniformLocation(prog, n);
  const uRes = U('uRes'), uTime = U('uTime'), uBass = U('uBass'), uMid = U('uMid'), uHue = U('uHue'), uVisc = U('uVisc'), uFlash = U('uFlash');

  let t = 0;
  let hue = 0;
  let speedS = 0.35;
  let bassS = 0;
  let midS = 0;
  let last = performance.now();
  const SCALE = 0.5; // render at half res: it's blurry liquid anyway

  function frame(now: number) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const inp = input();
    // visual speed ~ rate^3: 1.0x -> 1, 0.75x -> .42, 0.65x -> .27; idle drift when stopped
    const target = inp.rate > 0 ? Math.pow(inp.rate, 3) : 0.18;
    speedS += (target - speedS) * Math.min(1, dt * 2.5);
    bassS += (inp.bass - bassS) * Math.min(1, dt * (inp.bass > bassS ? 18 : 4));
    midS += (inp.mid - midS) * Math.min(1, dt * 6);
    t += dt * speedS * 1.6;
    hue += dt * speedS * (0.015 + midS * 0.09);
    const visc = Math.min(1, Math.max(0, (1 - speedS) * 1.1));

    const w = Math.round(canvas.clientWidth * SCALE);
    const hh = Math.round(canvas.clientHeight * SCALE);
    if (canvas.width !== w || canvas.height !== hh) {
      canvas.width = w;
      canvas.height = hh;
    }
    gl!.viewport(0, 0, w, hh);
    gl!.uniform2f(uRes, w, hh);
    gl!.uniform1f(uTime, t);
    gl!.uniform1f(uBass, bassS);
    gl!.uniform1f(uMid, midS);
    gl!.uniform1f(uHue, hue);
    gl!.uniform1f(uVisc, visc);
    gl!.uniform1f(uFlash, inp.flash);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return { clock: () => t, speed: () => speedS };
}
