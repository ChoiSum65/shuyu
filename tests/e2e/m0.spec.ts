import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {parse} from 'yaml'
import Ajv from 'ajv/dist/2020.js'

const api = '/api/v1'
const first = 'B00003821'
const path = '/books/'+first
const spec=parse(readFileSync('packages/contracts/openapi.yaml','utf8'))
const ajv=new Ajv({strict:false,validateFormats:false})
const schema=(name:string)=>ajv.compile({components:spec.components,$ref:'#/components/schemas/'+name})
const bookOk=schema('Book'), contextOk=schema('Context')
const samples=JSON.parse(readFileSync('packages/contracts/examples/contexts.json','utf8'))
const pwd=process.env.M0_PASSWORD
function headersFor(name:string):Record<string,string>{
  if(!name)return {}
  if(!pwd)throw Error('M0_PASSWORD must match the local API process')
  return {Authorization:'Basic '+Buffer.from(name+':'+pwd).toString('base64')}
}

test('公开 SSR 源码和单册边界',async({request})=>{
  const html=await (await request.get(path,{headers:headersFor('invited')})).text()
  expect(html).toContain('山茶文具店')
  expect(html).not.toMatch(/respondBy|INVITEE|queuePosition|Authorization|cy_m0|127\.0\.0\.1:18080/)
  const list=(await (await request.get(api+'/home')).json()).items
  expect(list).toHaveLength(4)
  for(const b of list)expect(bookOk(b),JSON.stringify(bookOk.errors)).toBeTruthy()
  expect(list[0].title).toBe(list[3].title)
  expect(list[0].queueSize).toBe(2)
  expect(list[3].queueSize).toBe(0)
  const missing=await request.get(api+'/books/B00000000')
  expect(missing.status()).toBe(404)
  expect((await missing.json()).code).toBe('BOOK_NOT_FOUND')
  expect((await request.get('/books/B00000000')).status()).toBe(404)
  expect((await request.get(api+'/actuator/health')).status()).toBe(404)
})
for(const [i,who] of ['','holder','invited','queued'].entries()){
  test('单册权限 '+samples[i].role,async({page})=>{
    await page.setExtraHTTPHeaders(headersFor(who))
    const pending=page.waitForResponse(r=>r.url().endsWith(first+'/context'))
    await page.goto(path)
    const res=await pending
    expect(res.headers()['cache-control']).toContain('no-store')
    const c=await res.json()
    expect(contextOk(c),JSON.stringify(contextOk.errors)).toBeTruthy()
    const {respondBy,...fields}=samples[i]
    expect(c).toMatchObject(fields)
    expect(Boolean(c.respondBy)).toBe(Boolean(respondBy))
    await expect(page.locator('.reader')).toContainText(['登录后可参与漂流','已发出邀请','你收到了一份传递邀请','第 1 位'][i]!)
    await page.locator('.reader').screenshot({path:'test-results/'+c.role+'.png'})
    if(i===0)await page.screenshot({path: 'test-results/detail.png',fullPage:true})
  })
}
for(const mobile of [false,true]){
  test('航行、切书与单城 '+(mobile?'mobile':'desktop'),async({browser,baseURL})=>{
    const size=mobile?{width:390,height:844}:{width:1440,height:900}
    const ctx=await browser.newContext({baseURL,viewport:size,hasTouch:mobile,isMobile:mobile,
      reducedMotion:'no-preference',recordVideo:process.env.M0_RECORD?{dir:'test-results/raw',size}:undefined})
    const page=await ctx.newPage()
    const label=mobile?'mobile':'desktop'
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error'||m.text().includes('Hydration'))errors.push(m.text())})
    try{
      await page.goto('/')
      const ship=page.locator('.boat')
      await expect(ship).toBeVisible()
      const start=await ship.getAttribute('style')
      await expect.poll(()=>ship.getAttribute('style')).not.toBe(start)
      await page.waitForTimeout(1200)
      await page.screenshot({path:'test-results/'+label+'.png',fullPage:true})
      expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(size.width)
      await expect(page.locator('.hp-storybook h2')).toHaveText('悉达多',{timeout:13000})
      await page.getByLabel('暂停航行').click()
      const freeze=await ship.getAttribute('style')
      await page.waitForTimeout(450)
      expect(await ship.getAttribute('style')).toBe(freeze)
      if(mobile){
        const client=await ctx.newCDPSession(page)
        for(const [type,x] of [['touchStart',320],['touchMove',190],['touchMove',80],['touchEnd',0]] as const){
          await client.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:490}]:[]})
        }
      }else{
        await page.locator('.hp-panel').press('ArrowRight')
      }
      await expect(page.locator('.hp-storybook h2')).toHaveText('我与地坛')
      await page.getByRole('button',{name:'新书出发'}).click()
      await page.getByLabel('暂停航行').click()
      await page.getByLabel('上一本').click()
      await expect(ship).toHaveCount(0)
      await expect(page.locator('.hp-town.stop b')).toHaveText('厦门')
      await page.getByLabel('继续航行').click()
      await expect(ship).toBeVisible({timeout:7000})
      await page.getByRole('button',{name:'查看详情'}).click()
      await expect(page.locator('.summary h1')).toHaveText('山茶文具店')
      await expect(page.locator('.reader')).toContainText('登录后')
      expect(errors).toEqual([])
    }finally{
      const video=page.video()
      await ctx.close()
      if(video)await video.saveAs('test-results/'+label+'.webm')
    }
  })
}
test('空候选和失效候选回退', async({page})=>{
  await page.goto('/')
  await page.route('**/api/v1/home?theme=live',async route=>{
    const response=await route.fetch()
    const {items}=await response.json()
    items[0].publicStatus='UNLISTED'
    await route.fulfill({json:{items}})
  })
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('.hp-storybook h2')).toHaveText('悉达多')
  await page.route('**/api/v1/home?theme=live',route=>route.fulfill({json:{items:[]}}))
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('h1')).toHaveText('暂时没有在漂流的书')
  await expect(page.locator('.hp-vacant')).toHaveCSS('background-image',/celadon\.jpg/)
})
