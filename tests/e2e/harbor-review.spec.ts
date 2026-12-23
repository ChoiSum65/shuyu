import {test,expect,type Page} from '@playwright/test'

// Verify the original three voyages before later suites add copies and stations.
const shot=(page:Page,name:string)=>page.screenshot({path:'test-results/q-'+name+'.png',animations:'disabled'})
test('固定视野下手动切书保持底图位置、缩放和全景',async({page})=>{
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/')
  await page.getByLabel('暂停航行').click()
  const chart=page.locator('.sea-chart')
  const title=page.locator('.hp-storybook h2')
  const view=()=>chart.boundingBox()
  async function switchBook(button:string){
    const before=await view()
    const book=await title.innerText()
    await page.getByLabel(button,{exact:true}).click()
    await expect(title).not.toHaveText(book)
    await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    expect(await view()).toEqual(before)
  }
  const original=await view()
  await switchBook('下一本')
  await switchBook('下一本')
  await page.getByLabel('放大地图').click()
  const zoomed=await view()
  expect(zoomed!.width).toBeGreaterThan(original!.width)
  await page.mouse.move(580,320)
  await page.mouse.down()
  await page.mouse.move(620,345,{steps:3})
  await page.mouse.up()
  expect((await view())!.x).not.toBe(zoomed!.x)
  await switchBook('上一本')
  await page.getByLabel('全景地图').click()
  expect((await view())!.width).toBeLessThan(original!.width)
  await switchBook('上一本')
})

test('Q02 Q10 拖图暂时停船，手动暂停不变，Escape 逐层退出',async({page})=>{
  await page.goto('/')
  const boat=page.locator('.boat')
  await expect(boat).toBeVisible()
  await page.getByLabel('放大地图').click()
  // Tiny movements must not trigger layout rounding or a second rocking animation.
  await expect(boat.locator('svg')).toHaveCSS('transform','none')
  const motion=await boat.evaluate(node=>new Promise<number[]>((resolve)=>{
    const points:number[]=[]
    function frame(){
      points.push(node.getBoundingClientRect().x)
      if(points.length===24)resolve(points)
      else requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }))
  expect(new Set(motion).size).toBeGreaterThan(15)
  expect(await boat.evaluate(el=>[el.style.left,el.style.top])).toEqual(['',''])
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
  await expect(page.locator('.library-cats [aria-pressed=true]')).toHaveText('文学')
})

test('跨区路线按底图定位，未知站不落点也不跨站连线',async({page})=>{
  const cities=['喀什地区','大兴安岭地区','三沙','未录入']
  await page.route('**/api/v1/home?theme=fresh',async route=>{
    const response=await route.fetch()
    const data=await response.json()
    const book=data.items[0]
    book.stations=cities.map((city,i)=>({...book.stations[0],kind:i?'RECEIVE':'PUBLISH',city}))
    await route.fulfill({response,json:{...data,items:[book]}})
  })
  await page.goto('/')
  await page.getByRole('button',{name:'新书出发'}).click()
  await expect(page.locator('.hp-town.major')).toHaveCount(3)
  await expect(page.locator('.hp-line-active')).toHaveCount(2)
  await expect(page.locator('.hp-town[data-hint="未录入"],.hp-boat')).toHaveCount(0)
  const chart=page.locator('.sea-chart')
  for(const width of [1440,390,360]){
    await page.setViewportSize({width,height:width===360?740:850})
    await expect(page.locator('canvas.hp-coast')).toBeVisible()
    await page.getByLabel('全景地图').click()
    await expect.poll(async()=>{
      const map=(await chart.boundingBox())!
      const field=(await page.locator('.hp-world').boundingBox())!
      const right=(await page.locator(width>850?'.hp-panel':'.hp-controls').boundingBox())!.x
      for(const city of cities.slice(0,3)){
        const pin=(await page.getByLabel(city+'城市书单',{exact:true}).boundingBox())!
        const x=pin.x+pin.width/2,y=pin.y+pin.height/2
        if(x<field.x||y<field.y||x>=right||y>=field.y+field.height)return false
        if(city==='喀什地区'&&(Math.abs((x-map.x)/map.width-(75.99-45)/120)>.001||
          Math.abs((y-map.y)/map.height-(72-39.47)/75)>.001))return false
      }
      return true
    }).toBe(true)
    await shot(page,'national-'+width)
  }
})

test('杭州湾海岸线保持细线，放大后按屏幕分辨率重绘',async({browser,baseURL})=>{
  const page=await browser.newPage({baseURL,viewport:{width:1440,height:900},deviceScaleFactor:2})
  try{
    await page.addInitScript(()=>{
      const stroke=CanvasRenderingContext2D.prototype.stroke
      CanvasRenderingContext2D.prototype.stroke=function(this: CanvasRenderingContext2D,path?:Path2D){
        if(this.canvas.classList.contains('hp-coast')){
          const px=this.lineWidth*this.getTransform().a/window.devicePixelRatio
          this.canvas.dataset.widest=String(Math.max(Number(this.canvas.dataset.widest||0),px))
        }
        if(path)stroke.call(this,path)
        else Reflect.apply(stroke,this,[])
      }
    })
    await page.goto('/')
    await page.getByLabel('选择城市').click()
    await page.getByRole('button',{name:'杭州',exact:true}).click()
    await expect(page.locator('.hp-townhead')).toContainText('杭州')
    const coast=page.locator('.hp-coast')
    const zoom=page.getByLabel('放大地图')
    for(let i=0;i<4;i++)await zoom.click()
    await expect(zoom).toBeDisabled()
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:850})
      await expect.poll(()=>coast.evaluate((el:HTMLCanvasElement)=>el.width)).toBe(width*2)
      const max=Number(await coast.getAttribute('data-widest'))
      expect(max).toBeGreaterThan(0)
      expect(max).toBeLessThan(1.1)
      await shot(page,'coast-'+width)
    }
  }finally{await page.close()}
})
