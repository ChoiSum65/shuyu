import {test,expect,firefox,webkit} from '@playwright/test'
import {actor,fixture} from './actors'
import {writeFileSync} from 'node:fs'

for(const engine of [null,firefox,webkit]){
  const name=engine?.name()??'chromium'
  test('M7 '+name+' 五档宽度、键盘与反馈',async({browser,baseURL})=>{
    test.setTimeout(100000)
    const b=engine?await engine.launch({channel:'',executablePath:engine.executablePath()}):browser
    const page=await b.newPage({baseURL})
    const errors:string[]=[]
    const samples:number[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      for (const width of [360,390,768,1280,1440]){
        await page.setViewportSize({width,height:844})
        for(const path of ['/','/library','/books/B00003821']){
          // Let the page finish its private session/context reads before a hard navigation.
          await page.goto(path,{waitUntil:'networkidle'})
          await expect(page.locator(path==='/'?'.boat':path==='/library'?'.card':'h1').first()).toBeVisible()
          expect(await page.evaluate(()=>document.documentElement.scrollWidth),path+' @'+width).toBeLessThanOrEqual(width)
          if(path==='/'){
            const trigger=page.locator('.hp-newslabel')
            await trigger.focus()
            await page.evaluate(()=>{
              document.addEventListener('keydown',()=>{
                performance.mark('start')
                new MutationObserver((_,obs)=>{
                  if(document.querySelector('dialog[open]')){
                    performance.mark('end')
                    obs.disconnect()
                  }
                }).observe(document.body,{childList:true,attributes:true,subtree:true})
              },{once:true})
            })
            await page.keyboard.press('Enter')
            await expect(page.locator('dialog[open]')).toBeVisible()
            samples.push(await page.evaluate(()=>performance.measure('feedback','start','end').duration))
            await page.keyboard.press('Escape')
            await expect(trigger).toBeFocused()
          }
          if(name==='chromium' && [360,1440].includes(width))
            await page.screenshot({path:'test-results/m7-'+width+'-'+(path.split('/')[1]||'home')+'.png'})
        }
      }
      expect(errors).toEqual([])
      console.log(name+' dialog ms '+JSON.stringify(samples))
      expect(Math.max(...samples)).toBeLessThanOrEqual(200)
    } finally { await page.close(); if(engine)await b.close() }
  })
}
test('M7 三本连续航行帧间隔（移动视口）',async({page})=>{
  test.setTimeout(55000)
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await expect(page.locator('.boat')).toBeVisible()
  const result=await page.evaluate(()=>new Promise<{frames:number[],changes:number[],views:string[]}>((resolve)=>{
    const frames:number[]=[],changes:number[]=[]
    const views=new Set<string>()
    let last='',previous=0
    function frame(t:number){
      const title=document.querySelector('.hp-storybook h2')?.textContent
      if(title&&last!==title){last=title; changes.push(Math.round(t))}
      if(previous)frames.push(Math.round(t-previous))
      previous=t
      const view=document.querySelector('.sea-chart')?.getAttribute('style')
      if(view && changes.length && t - changes[0]! > 500)views.add(view)
      if(changes.length>=3 && t - changes[2]! > 500)resolve({frames,changes,views:[...views]})
      else requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }))
  writeFileSync('test-results/m7-frames.json',JSON.stringify(result))
  expect(result.views).toHaveLength(1)
  console.log('Frame intervals',result.frames.length,Math.max(...result.frames),result.frames.filter(x=>x>50).length,result.changes)
})
test('M7 旧会话失效与诊断隔离',async({request})=>{
  const a=await actor(request,'验收读者')
  await a.call('me')
  fixture("UPDATE spring_session SET expiry_time=0,last_access_time=0")
  await a.call('me','GET',undefined,401)
  for(const path of ['actuator/metrics','api/v1/actuator/metrics','api/v1/debug/clock','api/v1/fixtures','api/v1/reset']){
    const res=await request.get('/'+path,{maxRedirects:0})
    if(path.startsWith('actuator/')){
      expect(res.status()).toBe(302)
      expect(res.headers().location).toBe('/')
    }else expect(res.status(),path).toBe(404)
  }
})
