import {test,expect,type Page} from '@playwright/test'

// Verify the original three voyages before later suites add copies and stations.
const shot=(page:Page,name:string)=>page.screenshot({path:'test-results/q-'+name+'.png',animations:'disabled'})
test('Q02 Q10 拖图暂时停船，手动暂停不变，Escape 逐层退出',async({page})=>{
  await page.goto('/')
  const boat=page.locator('.boat')
  await expect(boat).toBeVisible()
  await page.getByLabel('放大地图').click()
  const pos=()=>boat.getAttribute('style')
  for(const paused of [false,true]){
    if(paused)await page.getByLabel('暂停航行').click()
    await page.mouse.move(580,320)
    await page.mouse.down()
    await page.mouse.move(610,335,{steps:3})
    await expect(page.locator('.hp-scene')).toHaveClass(/hp-still/)
    const frozen=await pos()
    await page.waitForTimeout(350)
    expect(await pos()).toEqual(frozen)
    await page.mouse.up()
    if(!paused)await expect.poll(pos).not.toEqual(frozen)
    else{
      await page.waitForTimeout(200)
      expect(await pos()).toEqual(frozen)
    }
  }
  await page.getByLabel('全景地图').click()
  await page.locator('.hp-journey').click()
  await page.locator('.searchbox input').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.hp-focused')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.hp-focused')).toHaveCount(0)
})

test('Q01 Q12 Q13 旅程、抽屉手势、地图操作区及苏杭返程标注',async({browser,baseURL})=>{
  const page=await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  try{
    await page.goto('/')
    await page.getByLabel('暂停航行').tap()
    await page.locator('.hp-journey').tap()
    const handle=page.locator('.hp-handle')
    const client=await page.context().newCDPSession(page)
    async function drag(delta:number){
      const box=(await handle.boundingBox())!
      const x=box.x+box.width/2,y=box.y+8
      for(const [type,d] of [['touchStart',0],['touchMove',delta/2],['touchMove',delta],['touchEnd',0]] as const)
        await client.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:y+d}]})
    }
    for(const width of [768,360,390]){
      await page.setViewportSize({width,height:width===360?740:844})
      await page.getByLabel('放大地图').tap()
      await page.getByLabel('缩小地图').tap()
      await page.getByLabel('全景地图').tap()
      const panel=(await page.locator('.hp-panel').boundingBox())!
      const controls=(await page.locator('.hp-controls').boundingBox())!
      expect(controls.y+controls.height).toBeLessThan(panel.y)
      await shot(page,'journey-'+width)
    }
    await drag(110)
    await expect(handle).toHaveAttribute('aria-expanded','false')
    await expect(page.locator('.hp-fold-title')).toHaveText('山茶文具店')
    await shot(page,'fold')
    await drag(-100)
    await expect(handle).toHaveAttribute('aria-expanded','true')
    await handle.tap()
    await expect(handle).toHaveAttribute('aria-expanded','false')
    await handle.tap()
    await page.getByLabel('返回上一步').tap()
    for(const city of ['广州','苏州']){
      await page.getByLabel('下一本',{exact:true}).tap()
      await expect(page.locator('.hp-town.balloon b')).toHaveText(city)
      await page.waitForTimeout(350)
      const collisions=await page.locator('.hp-mini .cover,.hp-town b,.boat svg,.hp-face .avatar').evaluateAll(els=>{
        const boxes=els.map(el=>el.getBoundingClientRect())
        return boxes.filter((r,i)=>boxes.slice(i+1).some(b=>r.left<b.right&&b.left<r.right&&b.bottom>r.top&&r.bottom>b.top)).length
      })
      expect(collisions).toEqual(0)
      await shot(page,city==='苏州'?'return':'neighbors')
    }
  }finally{await page.close()}
})

test('Q04 Q11 搜索有无结果、清词保留分类、调整窗口关闭排序',async({page})=>{
  await page.goto('/library?category=文学')
  await page.locator('.tool.sort').click()
  await expect(page.locator('.sort-menu')).toBeVisible()
  await page.setViewportSize({width:900,height:900})
  await expect(page.locator('.sort-menu')).toHaveCount(0)
  await page.setViewportSize({width:390,height:844})
  await page.locator('.mob-search').click()
  const input=page.locator('.searchbox input')
  await input.fill('悉达多')
  await expect(page.locator('.card')).toHaveCount(1)
  await expect(page.locator('.hero')).toHaveCount(0)
  expect((await page.locator('.card').boundingBox())!.y).toBeLessThan(265)
  await shot(page,'search')
  await input.fill('一本没有匹配的书')
  await expect(page.locator('.empty')).toBeVisible()
  await expect(page.locator('.hero')).toHaveCount(0)
  await input.fill('')
  await expect(page.locator('.hero')).toBeVisible()
  await expect(page.locator('.categories [aria-pressed=true]')).toHaveText('文学')
})
