/**
 * [INPUT]: Node 内建测试器执行离线字幕、起音查询和补画脚本。
 * [OUTPUT]: node --test tests/VideoStage.test.mjs 校验取景、字幕、动效、切镜与孤立故障恢复。
 * [POS]: 用内存节点校验台词和绘制顺序。WebKit 负责最终排版。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

function runtime(file) {
  return readFileSync(new URL('../ext/sip-native/src/' + file, import.meta.url), 'utf8')
}

function clock(cues) {
  return runInNewContext(runtime('video_stage_clock.js'))(cues)
}

test('脚本只坏一帧时，按原帧率和本镜边界重采样，不改正常帧', () => {
  const wrap = runInNewContext('(' + runtime('video_stage_seek.js') + ')')
  for (const fps of [24, 25, 30, 60]) {
    const calls = [], t = 1.5
    const sample = wrap(time => {
      calls.push(time)
      if (Math.abs(time-t) < .65/fps) throw Error('单帧故障')
      return true
    }, [{startSec:1, endSec:2}])
    assert.equal(sample(t-1/fps, fps), false)
    assert.deepEqual(calls, [t-1/fps])
    assert.equal(sample(t, fps), true)
    assert.ok(calls.at(-1) < t && calls.at(-1) > t-1/fps)
    assert.ok(calls.every(time => time >= t-1/fps && time < t+1/fps))
    assert.equal(sample(t+1/fps, fps), false)
    assert.throws(() => sample(t), /单帧故障/)
  }
})

test('不可跨镜借用画面，连续脚本故障保留原始错误', () => {
  const wrap = runInNewContext('(' + runtime('video_stage_seek.js') + ')')
  const cues = [{startSec:0,endSec:1}, {startSec:1,endSec:2}]
  for (const time of [0, .999, 1, 1.999, 2]) {
    const calls = []
    const run = wrap(t => { calls.push(t); if(t===time) throw Error('切点') }, cues)
    assert.throws(() => run(time, 24), /切点/)
    assert.deepEqual(calls, [time])
  }
  const run = wrap(t => { if(t>=.5) throw Error(t===.5 ? '原始故障' : '持续异常') }, cues)
  assert.throws(() => run(.5, 24), /原始故障/)
})

test('预检按采样序号返回脚本异常，普通布局问题不触发补画', () => {
  const script = runInNewContext(runtime('video_stage_audit.js'), {
    window:{ __sipVideoSeek(t){ if (t===3) throw Error('出错的镜头') } },
    document:{
      getElementById:()=>null,
      body:{querySelectorAll:()=>[{
        parentElement:null, childNodes:[{nodeType:3,nodeValue:'边界文字'}],
        closest:()=>false, localName:'p',
        getBoundingClientRect:()=>({left:50,top:400,width:500,height:80,right:550,bottom:480})
      }]}
    },
    getComputedStyle:()=>({visibility:'visible',opacity:1,display:'block',fontSize:'36px'})
  })
  const result = JSON.parse(script({times:[1,3,5],width:400,height:720,safe:100}))
  assert.equal(result.fatal, true)
  assert.deepEqual(result.failed,[1])
  assert.equal(result.labels.length,3)
  assert.ok(result.issues.some(msg=>msg.includes('文字横向超出')))
})

test('完整取景只保护本镜绑定的图片，复用同一节点做特写时恢复原样', () => {
  const original='file:///job/assets/cover.png'
  function img(src,w=600) {
    const vars=new Map()
    return {src,clientWidth:w,clientHeight:480,isConnected:true,vars,
      setAttribute(k,v){ vars.set(k,v) },removeAttribute(k){ vars.delete(k) },
      style:{ setProperty(k,v){vars.set(k,v)}, getPropertyValue(k){return vars.get(k)},
         removeProperty(k){vars.delete(k)} }}
  }
  const first=img(original), watermark=img('file:///job/assets/logo.png'), hidden=img(original,1)
  const protect=runInNewContext(runtime('video_stage_media.js'),{
    URL,document:{baseURI:'file:///job/stage.html',images:[first,watermark,hidden]},
    getComputedStyle:()=>({transform:'scale(1.25)'}),
    DOMMatrixReadOnly:class {a=1.25; d=1.25}
  })
  assert.equal(protect({}),null)
  const seek=protect({1:['./assets/cover.png']})
  first.complete=false
  first.clientHeight=0
  seek(1)
  assert.ok(first.vars.has('data-sip-frame'), '切镜时尚未解码的原图，首帧就应采用完整取景')
  first.complete=true
  first.clientHeight=480
  seek(1)
  assert.equal(first.vars.get('--sip-frame-x'),'60.00px')
  assert.equal(first.vars.get('--sip-frame-y'),'48.00px')
  assert.equal(watermark.vars.size+hidden.vars.size,0)
  seek(2)
  assert.equal(first.vars.size,0)
  seek(1)
  first.src=watermark.src
  seek(1)
  assert.equal(first.vars.size,0)
})

test('补画与普通舞台按原话的第几次出现取起音，跨镜倒放不串时', () => {
  const shot=clock([
    {id:'x',startSec:0,endSec:3,speech:2.5,parts:[
      {text:'𠮷，AI',at:0,marks:[0,.2,.2]},
      {text:'又说 AI',at:.6,marks:[.6,.64,.84,.84]}
    ]},
    {id:'y',startSec:3,endSec:5,speech:2,parts:[{text:'黑白',at:0}]}
  ])
  assert.equal(shot(0).at('𠮷'),0)
  assert.equal(shot(0).at('ai'),.5)
  assert.equal(shot(0).at('AI',2),2.1)
  assert.equal(shot(2).at('！！'),null)
  assert.equal(shot(3).at('AI'),null)
  assert.equal(shot(4).at('白'),4)
  assert.equal(shot(5).progress,1)
  assert.equal(shot(5.1),null)
  assert.equal(shot(2).id,'x')
})

test('局部补画只接管所选镜头，按旁白起音绘制两种不同路径', () => {
  const lines=[], inherited=[]
  const canvas={style:{},getContext:()=>new Proxy({
    fillText(text){lines.push(text)},
    createRadialGradient(){return {addColorStop(){}}},
    measureText(text){return {width:text.length * 25}},
  },{get(obj,key){return obj[key] ?? (()=>{})}})}
  const narration='绿光直行，黄光散开'
  const scenes=[0,4,8].map(startSec=>({
    startSec,endSec:startSec+4,narration,headline:'光的路径',visualBeat:'画出两束光'
  }))
  const shot=clock(scenes.map(s=>({...s,speech:4,parts:[
    {text:narration,at:0,marks:[.25,.25,.3,.4,.75,.75,.8,.9]}]})))
  const window={SipStage:{shot},__sipVideoSeek:t=>inherited.push(t)}
  const draw=runInNewContext(runtime('video_storyboard.js'),{
    window,document:{getElementById:()=>canvas}
  })
  draw({scenes,selected:[1],files:{},palette:{},width:720,height:1280})
  const seek=t=>{lines.length=0; window.__sipVideoSeek(t); return lines.slice()}
  assert.ok(!seek(4.6).includes('绿光'))
  assert.ok(seek(5.1).includes('绿光'))
  assert.ok(seek(7.1).includes('黄光'))
  assert.ok(!seek(6.8).includes('黄光'))
  assert.equal(canvas.style.display,'block')
  seek(8)
  assert.equal(canvas.style.display,'none')
  assert.deepEqual(inherited,[0,8])
})

function hud(cues) {
  const nodes = new Map()
  const element = () => ({
    childNodes: [], style: {}, scrollHeight: 150,
    set textContent(s) { this.text = s; this.childNodes.length = 0 },
    get textContent() { return this.childNodes.length ? this.childNodes.map(n => n.textContent).join('') : this.text },
    appendChild(n) { this.childNodes.push(n) },
  })
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, element())
    return nodes.get(id)
  }
  Object.defineProperty(get('sip-sub-pill'), 'scrollHeight', {get: () =>
    get('sip-sub-secondary').style.display === 'none' ? 100 : 150})
  const seek = runInNewContext(runtime('video_caption_hud.js') + '\nupdateHud', {
    CUES: cues, TOTAL: cues.at(-1).endSec, SHOW_SUBS: true, maxHeight: 90,
    document: {getElementById: get, createElement: element}
  })
  const line = get('sip-sub-primary')
  return t => {
    seek(t)
    return {
      text: line.textContent,
      translation: get('sip-sub-secondary').textContent,
      offset: get('sip-sub-pill').style.marginBottom,
      active: line.childNodes.find(n => n.className.endsWith('-now'))?.textContent,
      opacity: Number(get('sip-sub-hud').style.opacity),
      scale: get('sip-sub-pill').style.transform,
      spans: line.childNodes.map(n => n.textContent)
    }
  }
}

test('问句退场时不把英文留给答句，主字幕保留译文占位，倒放恢复原基线', () => {
  const seek=hud([{startSec:0,endSec:8,speech:8,parts:[{text:'要吗？',at:0},{text:'要。',at:.5}],
    translation:[{text:'Need it?',at:0},{text:'',at:.5}]}])
  const answer=seek(4)
  assert.equal(answer.text,'要。')
  assert.equal(answer.translation,'')
  assert.equal(answer.offset,'30px')
  assert.equal(seek(3.999).translation,'Need it?')
  assert.equal(seek(3.999).offset,'0px')
  assert.deepEqual(seek(4),answer)
})

test('同文不同节奏按起音高亮，停顿中不提前点亮下一词', () => {
  const seek = hud([
    {startSec:0,endSec:4,speech:4,parts:[{text:'Blue, then red!',at:0,marks:[0,0,0,0,.2,.2,.2,.2,.90,.90,.90]}]},
    {startSec:4,endSec:8,speech:4,parts:[{text:'Blue, then red!',at:0,marks:[0,0,0,0,.1,.1,.1,.1,.5,.5,.5]}]}
  ])
  assert.match(seek(3.5).active, /then/)
  assert.match(seek(3.6).active, /red/)
  assert.match(seek(7.5).active, /red/)
  assert.match(seek(3.5).active, /then/)
  assert.equal(seek(3.5).text, 'Blue, then red!')
})

test('切镜不多留前镜两帧，查找空档不会提前显示结尾', () => {
  const seek = hud([
    {startSec:.2,endSec:2,speech:1.8,parts:[{text:'第一镜',at:0}]},
    {startSec:2,endSec:5,speech:2.7,parts:[{text:'第二镜',at:0},{text:'收尾',at:.5}]}
  ])
  assert.equal(seek(0).opacity,0)
  assert.equal(seek(2).text,'第二镜')
  assert.ok(seek(2.04).opacity > .8)
  assert.equal(seek(3.35).text,'收尾')
  assert.equal(seek(1.99).text,'第一镜')
})

test('数字、日期和表情不被拆散，双语字幕缩放受安全区约束', () => {
  const str = '拍摄于2015年4月15日，下降1,234.5%🌅'
  const view = hud([{startSec:0,endSec:4,speech:4,parts:[{text:str,at:0}],translation:[{text:'Sunset',at:0}]}])(1)
  assert.equal(view.text,str)
  assert.ok(view.spans.some(word => word.includes('2015年4月15日')))
  assert.ok(view.spans.some(word => word.includes('1,234.5%')))
  assert.ok(view.spans.some(word => word.includes('🌅')))
  assert.ok(parseFloat(view.scale.split('(')[1])<=.6)
})
