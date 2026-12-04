"""Run with Python Playwright and Chromium. Optionally set CHROMIUM_PATH or pass an unpacked plugin directory."""
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1] / 'LayerOrganizerUXP'
fixture = """
const modules={};
window.require=function req(name){
  if(name==='uxp')return {entrypoints:{setup:()=>window.addEventListener('load',()=>req('./panel.js')(host).show())}};
  if(!modules[name]){const m={exports:{}};modules[name]=m;new Function('module','require',sources[name])(m,req);}
  return modules[name].exports;
};
const frame={left:0,top:0,right:200,bottom:100}, rows=[];
function row(id,group=false,parents=[],locked=false){
  const bounds=group?{...frame,right:500}:frame;
  return {id,name:'layer'+id,path:'layer'+id,parents,group,bounds,effectBounds:bounds,visible:true,
    depth:parents.length,kind:group?7:1,selfLocked:locked};
}
rows.push(row(1),row(2,true),row(3,false,[2]),row(4,false,[2],true),row(5,false,[2]),row(6));
for(let i=7;i<=80;i++)rows.push(row(i));
const doc={id:1,name:'demo.psd',width:520,height:120,hostMajor:24,rows,frame,activeID:1,marqueeStamp:'same',
  containers:[{parent:null,layers:rows.filter(r=>!r.parents.length)},{parent:2,layers:rows.filter(r=>r.parents.length)}]};
window.previews=0;
const host={current:async()=>doc,marqueeStamp:async()=>'same',readFrame:async()=>doc,activeLayerID:async()=>1,onMarqueeChange(){},
  focusResource:async(source,items)=>{window.previews++;window.previewIDs=items.map(r=>r.id);
    return {width:100,height:60,locations:new Map(items.map(r=>[r.id,{left:0,top:0,right:40,bottom:30}])),
      src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfXcAAAAASUVORK5CYII='};},
  pick:async(id,ids)=>{window.submitted=ids;return ids.length;}
};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--in-process-gpu'])
    for width in (275,360):
        page = browser.new_page(viewport={'width':width,'height':520})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.set_default_timeout(5000)
        page.add_init_script('window.sources='+json.dumps({'./'+p.name:p.read_text() for p in root.glob('*.js')})+';'+fixture)
        page.goto((root/'index.html').as_uri())
        page.wait_for_function('window.previews>0')
        def click(n,*keys): page.locator(f'#row-{n} .layer-name').click(modifiers=list(keys))
        def ids(): return page.locator('#rows input:checked').evaluate_all("xs=>xs.map(x=>Number(x.closest('.layer-row').id.slice(4)))")
        def expect(target):
            assert ids()==target,(ids(),target)
            assert page.locator('#rows .is-checked').count()==len(target)
        click(1);expect([1])
        click(6,'Shift');expect([1,3,5,6])
        click(3,'Shift');expect([1,3])
        click(7,'Control');expect([1,3,7])
        click(3,'Control');expect([1,7])
        click(6,'Control','Shift');expect([1,3,5,6,7])
        page.locator('#row-2 .folder-toggle').click()
        click(1);click(6,'Shift');expect([1,6])
        page.locator('#row-2 .folder-toggle').click()
        click(1);click(79,'Shift')
        assert len(ids())==77 and 4 not in ids() and 2 not in ids()
        click(70);click(75,'Control');expect([70,75])
        # Simulate a native button click which omits modifiers after pointerdown.
        page.locator('#row-76 .layer-name').evaluate("""b=>{b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,ctrlKey:true}));b.click()}""")
        expect([70,75,76])
        page.locator('#row-78 input').check()
        expect([70,75,76,78])
        page.wait_for_function('JSON.stringify(window.previewIDs)==="[70,75,76,78]"')
        page.locator('#select-ps').click();page.wait_for_function('window.submitted.length===4')
        assert page.evaluate('window.submitted')==[70,75,76,78]
        page.locator('#row-75 .layer-name').dblclick()
        page.wait_for_selector('#inline-name');expect([70,75,76,78])
        page.keyboard.press('Escape')
        stage=page.locator('#stage')
        def image_width(): return page.locator('#resource').bounding_box()['width']
        def scroll(): return page.locator('#scroll').evaluate('e=>e.scrollTop')
        def zoom_out(): stage.hover();page.mouse.wheel(0,120);page.wait_for_timeout(100)
        page.wait_for_function("document.querySelector('#resource').style.display!=='none'")
        stage.hover();initial=image_width();pos=scroll();reads=page.evaluate('window.previews')
        page.mouse.wheel(0,-120);page.wait_for_timeout(100)
        assert image_width()>initial and scroll()==pos
        zoom_out();assert abs(image_width()-initial)<1 and scroll()==pos
        page.wait_for_timeout(120)
        page.locator('#zoom-input').evaluate('e=>{e.scrollTop-=180}')
        page.wait_for_function(f"document.querySelector('#resource').getBoundingClientRect().width>{initial}+1")
        assert scroll()==pos and page.evaluate('window.previews')==reads
        page.locator('#fit').click();assert abs(image_width()-initial)<1
        # Legacy input reports wheelDelta instead of deltaY. At the zoom limit it
        # must still consume the gesture without resetting the viewport.
        page.wait_for_timeout(120)
        page.locator('#zoom-input').evaluate("""node=>{
          for(let i=0;i<55;i++){const e=new Event('mousewheel',{bubbles:true,cancelable:true});
            Object.defineProperty(e,'wheelDelta',{value:120});node.dispatchEvent(e);
            if(!e.defaultPrevented)throw Error('unconsumed wheel');}
        }""")
        assert abs(image_width()-initial*16)<2 and scroll()==pos
        page.locator('#fit').click()
        # The header and empty preview must consume wheel without moving the list.
        page.locator('.preview-bar').hover();page.mouse.wheel(0,130);page.wait_for_timeout(100);assert scroll()==pos
        page.locator('#all-label').click();page.locator('#all-label').click();expect([])
        stage.hover();pos=scroll();page.mouse.wheel(0,360);page.wait_for_timeout(100);assert scroll()==pos
        page.locator('#scroll').evaluate('e=>e.scrollTop=0');page.locator('#rows').locator('.layer-row').first.hover()
        page.mouse.wheel(0,200);page.wait_for_timeout(100);assert scroll()>0
        assert not errors,errors
        print('PASS',width,'px',root.name,'selection, preview, host IDs, wheel and native scroll isolation',flush=True)
        page.close()
    browser.close()
