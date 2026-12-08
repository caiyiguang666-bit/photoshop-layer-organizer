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
rows.push(row(1),row(2,true),row(3,false,[2]),row(4,false,[2],true),row(5,false,[2]),row(81,true,[2]),row(82,false,[2,81]),row(83,false,[2,81]),row(84,false,[2]),row(85,true,[2]),row(6));
for(let i=7;i<=80;i++)rows.push(row(i));
for(const r of rows.filter(r=>r.id===81||r.id===85))r.bounds=r.effectBounds=frame;
rows.push({...row(90,false,[2]),bounds:{...frame,left:330,right:400},effectBounds:{...frame,left:330,right:400}});
rows.splice(3,0,{...row(91,false,[2]),clipped:true,bounds:null,effectBounds:null});
const doc={id:1,name:'demo.psd',width:520,height:120,hostMajor:24,filePath:'C:/fixture/demo.psd',rows,frame,activeID:1,marqueeStamp:'same',
  containers:[null,2,81,85].map(parent=>({parent,layers:rows.filter(r=>(r.parents[r.parents.length-1]||null)===parent)}))};
window.previews=0;
let active=doc;
window.lockFirst=()=>{window.staleGroup=true;rows[0].selfLocked=true;};
window.onlyPending=()=>{rows.forEach(r=>{if(!r.group&&r.id!==91)r.selfLocked=true;});active={...doc,marqueeStamp:'locked'};window.notify();};
const host={current:async()=>active,marqueeStamp:async()=>active.marqueeStamp,readFrame:async()=>({...active}),activeLayerID:async()=>1,onMarqueeChange(fn){window.notify=fn;},
  focusResource:async(source,items)=>{window.previews++;window.previewIDs=items.map(r=>r.id);
    if(window.delayPreview){window.delayPreview=false;await new Promise(r=>window.resumePreview=r);}
    return {width:100,height:60,sourceBounds:{left:10,top:10,right:110,bottom:70},note:items.map(r=>r.id).join(','),locations:new Map(items.map(r=>[r.id,{left:0,top:0,right:40,bottom:30}])),
      src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfXcAAAAASUVORK5CYII='};},
  rename:async(id,changes)=>{for(const change of changes){const r=rows.find(r=>r.id===change.id);if(r.name!==change.name)throw Error('stale');r.name=r.path=change.nextName;}return changes.length;},
  moveToFolder:async(id,source,target,frame,manual,parent)=>{window.moves=(window.moves||[]).concat([[source,target,parent]]);return true;},
  setLock:async(id,key,on)=>{
    const group=rows.find(r=>r.id===key);group.selfLocked=group.fullyLocked=on;
    for(const r of rows){
      r.inherited=r.parents.some(k=>rows.find(a=>a.id===k).selfLocked);
      r.locked=r.inherited||r.selfLocked;
    }
  },
  group:async(id,ids,name)=>{
    if(window.staleGroup){const e=Error('图层清单已变化');e.code='STALE_SCOPE';throw e;}
    window.groupIDs=ids;return {id:1000,name};},
  scanClean:async()=>{
    const outer=row(301,true),inner=row(302,true,[301]);
    const snapshot={rows:[outer,inner],containers:[{parent:null,layers:[outer]},{parent:301,layers:[inner]},{parent:302,layers:[]}]};
    return {snapshot,stamp:'trial',empty:[],folders:[],nested:[outer],metaCount:0};
  },
  trialNested:async()=>{active={id:100,name:'临时副本'};await new Promise(r=>setTimeout(r,750));active=doc;},
  applyNested:async()=>{window.applied=true;},
  pick:async(id,ids)=>{window.submitted=ids;return ids.length;}
};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--in-process-gpu'])
    for width in (275,320,360):
        page = browser.new_page(viewport={'width':width,'height':604})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.set_default_timeout(5000)
        page.add_init_script('window.sources='+json.dumps({'./'+p.name:p.read_text(encoding='utf-8') for p in root.glob('*.js')})+';'+fixture)
        page.goto((root/'index.html').as_uri())
        page.wait_for_function('window.previews>0')
        def check(n,*keys): page.locator(f'#row-{n} input').click(modifiers=list(keys))
        def click(n,*keys): page.locator(f'#row-{n} .layer-name').click(modifiers=list(keys))
        def ids(): return page.locator('#rows .resource-check:checked').evaluate_all("xs=>xs.map(x=>Number(x.closest('.layer-row').id.slice(4)))")
        def expect(target):
            assert ids()==target,(ids(),target)
            assert page.locator('#rows .is-checked').count()==len(target)
        # A five-resource group includes a collapsed subfolder, a locked layer,
        # an empty folder and an off-frame sibling. Only the five confirmed hits count.
        lock=page.locator('#row-2 .layer-name + .lock')
        assert page.locator('#row-2 .folder-icon img').evaluate('e=>e.complete&&e.naturalWidth>0')
        assert lock.locator('img').get_attribute('src').endswith('lock-open.png')
        lock.click();page.wait_for_function("document.querySelector('#row-2 .lock').getAttribute('aria-pressed')==='true'")
        assert lock.locator('img').get_attribute('src').endswith('lock-closed.png')
        assert page.locator('#row-3 input').is_disabled() and not page.locator('#row-3 input').is_checked()
        assert page.locator('#row-1 input').is_checked() and '已锁定' in page.locator('#row-2').inner_text()
        lock.press('Enter');page.wait_for_function("document.querySelector('#row-2 .lock').getAttribute('aria-pressed')==='false'")
        assert page.locator('#row-3 input').is_enabled() and page.locator('#row-4 input').is_disabled()
        # Exercise host events without click.detail or pointer button fields.
        group_name=page.locator('#row-2 .layer-name')
        group_name.evaluate("e=>{e.click();e.click()}")
        page.locator('#inline-name').fill('活动界面')
        page.locator('#inline-name').press('Enter')
        page.wait_for_function("document.querySelector('#row-2 .layer-name').textContent==='活动界面'")
        click(1); page.keyboard.press('F2')
        page.locator('#inline-name').fill('主标题')
        page.locator('#inline-name').press('Enter')
        page.wait_for_function("document.querySelector('#row-1 .layer-name').textContent==='主标题'")
        click(1);page.keyboard.press('Alt+m')
        page.locator('.destination').filter(has_text='活动界面').click()
        page.wait_for_function('window.moves?.length===1')
        page.locator('#row-1 .layer-name').scroll_into_view_if_needed()
        page.locator('#row-2').scroll_into_view_if_needed()
        first=page.locator('#row-1 .layer-name').bounding_box()
        target=page.locator('#row-2').bounding_box()
        page.mouse.move(first['x']+5,first['y']+6);page.mouse.down()
        page.mouse.move(target['x']+20,target['y']+8);page.wait_for_timeout(375)
        assert 'drop-target' in page.locator('#row-2').get_attribute('class')
        page.mouse.up();page.wait_for_function('window.moves.length===2')
        assert page.evaluate('window.moves')==[[1,2,None],[1,2,None]]
        check(2)
        page.locator('#all-label').click();expect([])
        check(70);check(3);click(1,'Shift');check(84,'Shift')
        group_ids=[3,5,82,83,84]
        expect(group_ids+[70])
        group=page.locator('#row-2 .group-check')
        assert group.is_checked() and page.locator('#row-2 .scope-count').inner_text()=='5 / 5'
        assert page.locator('#row-85 .group-check').count()==0 and page.locator('#row-90').count()==0
        check(5,'Control');assert group.evaluate('e=>e.indeterminate') and page.locator('#row-2 .scope-count').inner_text()=='4 / 5'
        check(2);expect(group_ids+[70])
        check(3);click(5);check(84,'Shift');expect([70])
        page.locator('#row-81 .folder-toggle').click()
        check(3);check(84,'Shift');expect([3,5,84,70])
        check(2);expect(group_ids+[70])
        page.locator('#row-2 .folder-toggle').click();check(2);expect([70]);check(2);expect(group_ids+[70])
        page.locator('#row-2 .folder-toggle').click()
        check(70);expect(group_ids)
        page.wait_for_function('JSON.stringify(window.previewIDs)==="[3,5,82,83,84]"')
        reads=page.evaluate('window.previews')
        click(3);click(5,'Control');expect(group_ids)
        assert page.locator('#focus-label').inner_text()=='layer5'
        click(70);expect(group_ids);assert page.locator('#focus-label').is_hidden();assert page.locator('#row-70.focus').count()==1
        click(84);assert page.evaluate('window.previews')==reads
        page.locator('#select-ps').click();page.wait_for_function('window.submitted')
        assert page.evaluate('window.submitted')==group_ids
        page.locator('#rename-many').click();assert page.locator('#drafts input').count()==5
        page.locator('#cancel-batch').click()
        page.locator('#row-5 .layer-name').dblclick()
        page.wait_for_selector('#inline-name');expect(group_ids);page.keyboard.press('Escape')
        page.locator('#create').click();page.locator('#confirm').click()
        page.wait_for_function('window.groupIDs');assert page.evaluate('window.groupIDs')==group_ids
        page.wait_for_selector('#veil',state='hidden')
        # Cross a long, scrolled list, then invalidate the starting row by collapsing its parent.
        check(2);expect([]);check(1);check(79,'Shift')
        assert 77<len(ids()) and 2 not in ids() and 4 not in ids() and 82 not in ids()
        check(3);page.locator('#row-2 .folder-toggle').click()
        check(80,'Shift');assert 80 in ids() and 70 in ids()
        page.locator('#row-2 .folder-toggle').click()
        check(2)
        swatch=page.locator('#row-2 .swatch')
        swatch.click()
        palette=page.locator('#dialog-body .palette').first
        colors=palette.locator('.color-chip').evaluate_all('xs=>xs.map(x=>getComputedStyle(x).backgroundColor)')
        assert len(set(colors))==12 and all(c!='rgba(0, 0, 0, 0)' for c in colors[1:])
        assert palette.get_by_role('button',name='红色',exact=True).evaluate('e=>e.tagName')=='DIV'
        page.get_by_role('button',name='红色',exact=True).click()
        assert '红色' in page.locator('#dialog-body .group-summary').inner_text()
        page.locator('#sync-step').click()
        assert page.get_by_role('button',name='PS 红色',exact=True).evaluate('e=>getComputedStyle(e).backgroundColor')==colors[1]
        page.get_by_role('button',name='返回文件夹色标').click()
        page.locator('#confirm').click();page.wait_for_selector('#veil',state='hidden')
        assert swatch.evaluate('e=>getComputedStyle(e).backgroundColor')==colors[1]
        swatch.click();page.locator('#custom-color').fill('#249BCF');page.locator('#confirm').click()
        page.wait_for_selector('#veil',state='hidden')
        assert swatch.evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(36, 155, 207)'
        stage=page.locator('#stage')
        def image_width(): return page.locator('#resource').bounding_box()['width']
        def scroll(): return page.locator('#scroll').evaluate('e=>e.scrollTop')
        def zoom_out(): stage.hover();page.mouse.wheel(0,120);page.wait_for_timeout(100)
        page.wait_for_function("document.querySelector('#resource').style.display!=='none'")
        stage.hover();initial=image_width();pos=scroll();reads=page.evaluate('window.previews')
        page.mouse.wheel(0,-120);page.wait_for_timeout(100)
        assert image_width()>initial and scroll()==pos
        # Drag the actual input surface, including diagonally with a narrow image.
        # A layer-name click must preserve pan, scale, pixels and all checkboxes.
        image=page.locator('#resource');frame_box=stage.bounding_box()
        x=frame_box['x']+frame_box['width']/2;y=frame_box['y']+frame_box['height']/2
        start=image.bounding_box();selected=ids()
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+32,y+21,steps=5);page.mouse.up()
        moved=image.bounding_box()
        assert abs(moved['x']-start['x']-32)<1 and abs(moved['y']-start['y']-21)<1
        assert moved['width']==start['width'] and scroll()==pos
        click(5);assert image.bounding_box()==moved and ids()==selected and page.evaluate('window.previews')==reads
        # Reposition after releasing, leaving the input surface and even losing capture.
        page.mouse.move(x-18,y-14);assert image.bounding_box()==moved
        page.mouse.down();page.mouse.move(x,frame_box['y']-15,steps=3);page.mouse.up()
        end=image.bounding_box();page.mouse.move(x,y);assert image.bounding_box()==end
        page.locator('#fit').click()
        centered=image.bounding_box()
        assert abs(centered['x']+centered['width']/2-x)<1 and abs(centered['y']+centered['height']/2-y)<1
        pos=scroll();stage.hover();page.mouse.wheel(0,-120);page.wait_for_timeout(100)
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
        if not page.locator('#all').is_checked(): page.locator('#all-label').click()
        page.locator('#all-label').click();expect([])
        # Pending clipping resources are manual. Header and group totals and the Shift
        # anchor remain independent of both manual review rows and bulk actions.
        check(1);check(91);check(3,'Shift');expect([1,3,91])
        check(91,'Shift');expect([1,3,91])
        check(2);check(2);expect([1,91])
        page.locator('#all-label').click();page.locator('#all-label').click();expect([91])
        assert not page.locator('#all').evaluate('e=>e.checked||e.indeterminate')
        check(5,'Shift');expect([1,3,91,5])
        check(91);page.locator('#all-label').click();page.locator('#all-label').click();expect([])
        stage.hover();pos=scroll();page.mouse.wheel(0,360);page.wait_for_timeout(100);assert scroll()==pos
        page.locator('#scroll').evaluate('e=>e.scrollTop=0');page.locator('#rows').locator('.layer-row').first.hover()
        page.mouse.wheel(0,200);page.wait_for_timeout(100);assert scroll()>0
        check(1);page.wait_for_function("document.querySelector('#preview-state').textContent==='1'")
        stage.hover();page.mouse.wheel(0,-120);page.wait_for_timeout(100)
        previous=image.bounding_box();old_src=image.get_attribute('src')
        rows_top=page.locator('#scroll').bounding_box()['y']
        page.evaluate('window.delayPreview=true');check(3)
        page.wait_for_function('!!window.resumePreview')
        assert image.is_visible() and image.get_attribute('src')==old_src and image.bounding_box()==previous
        assert page.locator('#empty-preview').is_hidden() and page.locator('#scroll').bounding_box()['y']==rows_top
        check(5);page.wait_for_function("document.querySelector('#preview-state').textContent==='1,3,5'")
        assert image.bounding_box()==previous and page.locator('#scroll').bounding_box()['y']==rows_top
        page.evaluate('window.resumePreview()')
        assert page.locator('#preview-state').inner_text()=='1,3,5'
        click(3);check(3);check(3)
        page.wait_for_function("document.querySelector('#preview-state').textContent==='1,3,5'")
        assert page.locator('#focus-label').is_hidden()
        page.locator('#create').click();page.evaluate('window.lockFirst()')
        page.locator('#confirm').click();page.wait_for_selector('#veil',state='hidden')
        expect([3,5]);assert page.locator('#row-1 input').is_disabled()
        assert '变化' in page.locator('#status').inner_text()
        page.locator('#clean-tab').click()
        tiles=page.locator('.clean-tile')
        assert tiles.count()==4 and all(t.get_attribute('aria-disabled')=='true' for t in tiles.all())
        page.locator('#scan-clean').click()
        # Use a genuine outer/inner pair when verifying the two structure views.
        page.get_by_role('button',name='待核对嵌套 · 1 处').click()
        assert page.locator('.structure-card').count()==2
        page.get_by_role('button',name='在临时副本中核对').click()
        apply=page.get_by_role('button',name='确认移除外层')
        page.wait_for_selector('.trial-passed');assert apply.is_disabled()
        page.locator('#clean-result input').check();assert apply.is_enabled()
        page.get_by_role('button',name='取消',exact=True).click()
        assert not page.evaluate('!!window.applied')
        page.locator('#organize-tab').click();expect([3,5])
        check(91);page.evaluate('window.onlyPending()')
        page.wait_for_function("document.querySelector('#all').disabled");expect([91])
        assert page.locator('#all-label').is_disabled() and page.locator('#row-2 .group-check').count()==0
        check(91);expect([]);assert page.locator('#select-ps').is_disabled()
        assert not errors,errors
        print('PASS',width,'px',root.name,'V1.11 manual clipping rows, persistent range anchor and focus, batch IDs, swatches, pan and zoom',flush=True)
        page.close()
    browser.close()
