import * as THREE from "three";

const VS = "varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }";

/** Один композит: світіння, кінематографічний тон, кольорокорекція. Без плівкового зерна. */
export class Post {
  private rt!: THREE.WebGLRenderTarget;
  private a = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private b = this.a.clone();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private blur = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader: VS,
    uniforms: { t: { value: null }, d: { value: new THREE.Vector2() }, cut: { value: 0 } },
    fragmentShader: `varying vec2 v; uniform sampler2D t; uniform vec2 d; uniform float cut;
      vec3 s(vec2 o){ vec3 c=min(texture2D(t,v+o).rgb,vec3(8.)); return cut>0. ? c*smoothstep(cut,cut*2.2,max(c.r,max(c.g,c.b))) : c; }
      void main(){ gl_FragColor=vec4(s(vec2(0.))*.227+(s(d*1.385)+s(-d*1.385))*.316+(s(d*3.231)+s(-d*3.231))*.0703,1.); }`,
  });
  private out = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader: VS,
    uniforms: { t: { value: null }, g: { value: null }, bloom: { value: 0 }, expo: { value: 1 }, px: { value: new THREE.Vector2() }, fx: { value: 1 } },
    fragmentShader: `varying vec2 v; uniform sampler2D t,g; uniform float bloom,expo;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      uniform vec2 px; uniform float fx;
      vec3 T(vec2 o){ return min(texture2D(t,v+o*px).rgb,vec3(20.)); }
      float Y(vec3 c){ float l=dot(c,vec3(.3,.6,.1)); return l/(1.+l); }
      // FXAA: згладжує краї на нижчих рівнях, де немає MSAA
      vec3 smoothEdges(){
        vec3 m=T(vec2(0.)); float M=Y(m),a=Y(T(vec2(-1.,-1.))),b=Y(T(vec2(1.,-1.))),c=Y(T(vec2(-1.,1.))),d=Y(T(vec2(1.,1.)));
        float lo=min(M,min(min(a,b),min(c,d))),hi=max(M,max(max(a,b),max(c,d)));
        if(hi-lo<max(.02,hi*.08)) return m;
        vec2 r=vec2(-((a+b)-(c+d)),(a+c)-(b+d));
        r=clamp(r/(min(abs(r.x),abs(r.y))+max((a+b+c+d)*.03,.004)),-6.,6.);
        vec3 A=.5*(T(r*-.1667)+T(r*.1667)), B=A*.5+.25*(T(r*-.5)+T(r*.5));
        float k=Y(B); return k<lo||k>hi?A:B;
      }
      // з MSAA краї вже гладкі: гасимо лише дрібний шум, контрастні лінії не чіпаємо
      vec3 calm(){
        vec3 m=T(vec2(0.)),a=T(vec2(-.75,-.75)),b=T(vec2(.75,-.75)),c=T(vec2(-.75,.75)),d=T(vec2(.75,.75));
        float M=Y(m),A=Y(a),B=Y(b),C=Y(c),D=Y(d);
        float r=max(M,max(max(A,B),max(C,D)))-min(M,min(min(A,B),min(C,D)));
        return mix((a+b+c+d)*.25,m,.38+.62*smoothstep(.16,.34,r));
      }
      void main(){
        vec3 c=fx>.5?smoothEdges():calm();
        if(bloom>0.) c+=texture2D(g,v).rgb*bloom;
        c*=expo*(1.-.32*pow(length((v-.5)*vec2(1.,.85))*1.35,3.));
        c=aces(c);
        float l=dot(c,vec3(.2126,.7152,.0722));
        c=mix(vec3(l),c,1.04);                                   // насиченість
        c=mix(c*vec3(.93,1.0,1.06),c*vec3(1.05,1.0,.93),smoothstep(.08,.6,l)); // холодні тіні, теплі світла
        c=pow(max(c,0.),vec3(1./2.2));
        // дизеринг у пів рівня яскравості: лише проти смуг на небі, оком не видно
        c+=(fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))-.5)/255.;
        gl_FragColor=vec4(c,1.);
      }`,
  });
  constructor(private r: THREE.WebGLRenderer) { this.quad.frustumCulled = false; }

  resize(w: number, h: number, samples: number) {
    if (this.rt && this.rt.samples === samples) this.rt.setSize(w, h);
    else {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
    }
    this.a.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    this.b.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
  }
  private pass(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.r.setRenderTarget(target);
    this.r.render(this.quad, this.cam);
  }
  render(scene: THREE.Scene, cam: THREE.Camera, bloom: boolean, expo: number) {
    this.r.setRenderTarget(this.rt);
    this.r.render(scene, cam);
    const u = this.blur.uniforms;
    if (bloom) {
      const { width: w, height: h } = this.a;
      const go = (src: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget, x: number, y: number, cut: number) => {
        u.t.value = src.texture; u.d.value.set(x / w, y / h); u.cut.value = cut; this.pass(this.blur, dst);
      };
      go(this.rt, this.a, 1, 0, 0.9); go(this.a, this.b, 0, 1, 0);
      go(this.b, this.a, 2.6, 0, 0); go(this.a, this.b, 0, 2.6, 0);
    }
    this.out.uniforms.t.value = this.rt.texture;
    this.out.uniforms.g.value = this.b.texture;
    this.out.uniforms.bloom.value = bloom ? 0.42 : 0;
    this.out.uniforms.expo.value = expo;
    this.out.uniforms.fx.value = this.rt.samples >= 4 ? 0 : 1;
    this.out.uniforms.px.value.set(1 / this.rt.width, 1 / this.rt.height);
    this.pass(this.out, null);
  }
  dispose() { this.rt?.dispose(); this.a.dispose(); this.b.dispose(); }
}
