import { validateAddressDraft, type Region } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError, firstFieldError } from '../../services/api'
import {
  createAddress,
  editAddress,
  fetchAddress,
  fetchAddresses,
  fetchRegions,
} from '../../services/books'
import { setAddressPickResult, setAuthReturnIntent } from '../../state/intent'
import { getEpoch, isLoggedIn } from '../../state/session'

const TAGS = ['家', '学校', '公司', '其他']

Page({
  data: {
    id: '',
    picking: false,
    name: '',
    phone: '',
    province: '',
    city: '',
    district: '',
    detail: '',
    tag: '',
    primary: false,
    primaryLocked: false,
    tags: TAGS,
    regionsLoaded: false,
    regionsError: false,
    provinces: [] as string[],
    cities: [] as string[],
    districts: [] as string[],
    districtNotNeeded: false,
    provinceIndex: 0,
    cityIndex: 0,
    districtIndex: 0,
    submitting: false,
    fieldError: '',
    errorText: '',
  },

  regions: [] as Region[],
  entryEpoch: 0,

  async onLoad(query: Record<string, string | undefined>) {
    if (!isLoggedIn()) {
      setAuthReturnIntent({ action: 'addresses' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    this.entryEpoch = getEpoch()
    const id = (query.id || '').trim()
    const picking = query.picking === '1'
    this.setData({ id, picking })
    await this.loadBootstrap()
  },

  onShow() {
    if (!isLoggedIn() || (this.entryEpoch && this.entryEpoch !== getEpoch())) {
      // V21-05: prevent editing stale address form after logout/account switch.
      this.setData({ name: '', phone: '', detail: '', province: '', city: '', district: '', id: '' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
    }
  },

  async loadBootstrap() {
    this.setData({ regionsError: false, errorText: '', fieldError: '' })
    const startEpoch = getEpoch()
    try {
      const [regRes, listRes] = await Promise.all([
        fetchRegions(),
        fetchAddresses().catch(() => ({ items: [] })),
      ])
      if (startEpoch !== getEpoch()) return
      this.regions = regRes.items
      const provinces = Array.from(new Set(this.regions.map(r => r.province)))
      this.setData({ provinces, regionsLoaded: true, regionsError: false })

      if (this.data.id) {
        const found = await fetchAddress(this.data.id)
        if (startEpoch !== getEpoch()) return
        this.applyRegionValues(found.province, found.city, found.district)
        this.setData({
          name: found.name,
          phone: found.phone,
          detail: found.detail,
          tag: found.tag || '',
          primary: found.primary,
          primaryLocked: found.primary,
        })
      } else {
        const isFirst = listRes.items.length === 0
        this.setData({
          primary: isFirst,
          primaryLocked: isFirst,
        })
      }
    } catch (err) {
      if (startEpoch !== getEpoch()) return
      if (err instanceof ApiError && err.status === 404) {
        getPlatform().toast('该地址已失效，请返回重试')
        void getPlatform().navigateBack()
        return
      }
      // V22-04: region load failure must block submission and offer explicit retry.
      this.setData({
        regionsLoaded: false,
        regionsError: true,
        errorText: '地区数据加载失败，请重试后再保存',
      })
    }
  },

  onRetryRegions() {
    void this.loadBootstrap()
  },

  applyRegionValues(province: string, city: string, district: string) {
    const provinces = this.data.provinces
    const pIdx = Math.max(0, provinces.indexOf(province))
    const cityItems = this.regions.filter(r => r.province === province)
    const cities = cityItems.map(r => r.city)
    const cIdx = Math.max(0, cities.indexOf(city))
    const foundCity = cityItems.find(r => r.city === city)
    const districts = foundCity ? foundCity.districts : []
    const dIdx = Math.max(0, districts.indexOf(district))
    this.setData({
      province,
      city,
      district,
      cities,
      districts,
      districtNotNeeded: Boolean(foundCity && districts.length === 0),
      provinceIndex: pIdx,
      cityIndex: cIdx,
      districtIndex: dIdx,
    })
  },

  onProvinceChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value)
    const province = this.data.provinces[idx] || ''
    const cityItems = this.regions.filter(r => r.province === province)
    const cities = cityItems.map(r => r.city)
    const autoCity = cities.length === 1 ? cities[0]! : ''
    const foundCity = autoCity ? cityItems[0] : undefined
    const districts = foundCity ? foundCity.districts : []
    const autoDistrict = districts.length === 1 ? districts[0]! : ''
    this.setData({
      province,
      provinceIndex: idx,
      cities,
      city: autoCity,
      cityIndex: 0,
      districts,
      district: autoDistrict,
      districtIndex: 0,
      districtNotNeeded: Boolean(foundCity && districts.length === 0),
      fieldError: ['province', 'city', 'district'].includes(this.data.fieldError) ? '' : this.data.fieldError,
      errorText: ['province', 'city', 'district'].includes(this.data.fieldError) ? '' : this.data.errorText,
    })
  },

  onCityChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value)
    const city = this.data.cities[idx] || ''
    const found = this.regions.find(r => r.province === this.data.province && r.city === city)
    const districts = found ? found.districts : []
    const autoDistrict = districts.length === 1 ? districts[0]! : ''
    this.setData({
      city,
      cityIndex: idx,
      districts,
      district: autoDistrict,
      districtIndex: 0,
      districtNotNeeded: Boolean(found && districts.length === 0),
      fieldError: ['city', 'district'].includes(this.data.fieldError) ? '' : this.data.fieldError,
      errorText: ['city', 'district'].includes(this.data.fieldError) ? '' : this.data.errorText,
    })
  },

  onDistrictChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value)
    const district = this.data.districts[idx] || ''
    this.setData({
      district,
      districtIndex: idx,
      fieldError: this.data.fieldError === 'district' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'district' ? '' : this.data.errorText,
    })
  },

  onInput(e: WechatMiniprogram.Input) {
    const key = String(e.currentTarget.dataset.field || '')
    if (!key) return
    this.setData({
      [key]: e.detail.value,
      fieldError: this.data.fieldError === key ? '' : this.data.fieldError,
      errorText: this.data.fieldError === key ? '' : this.data.errorText,
    })
  },

  onPickTag(e: WechatMiniprogram.BaseEvent) {
    const value = String(e.currentTarget.dataset.tag || '')
    this.setData({ tag: this.data.tag === value ? '' : value })
  },

  onTogglePrimary() {
    if (this.data.primaryLocked) return
    this.setData({ primary: !this.data.primary })
  },

  onCancel() {
    void getPlatform().navigateBack()
  },

  async onSave() {
    if (this.data.submitting) return
    const payload = {
      name: this.data.name.trim(),
      phone: this.data.phone.trim(),
      province: this.data.province,
      city: this.data.city,
      district: this.data.districts.length ? this.data.district : '',
      detail: this.data.detail.trim(),
      tag: this.data.tag,
      primary: this.data.primaryLocked ? true : this.data.primary,
    }
    const issue = validateAddressDraft(payload, {
      regionsLoaded: this.data.regionsLoaded,
      hasDistrictOptions: this.data.districts.length > 0,
    })
    if (issue) {
      this.setData({ fieldError: issue.field, errorText: issue.message })
      return
    }

    this.setData({ submitting: true, fieldError: '', errorText: '' })
    try {
      const saved = this.data.id
        ? await editAddress(this.data.id, payload)
        : await createAddress(payload)
      if (this.data.picking) {
        setAddressPickResult(saved.id)
        getPlatform().toast('已保存并回填本次地址')
        await getPlatform().navigateBack(2)
        return
      }
      getPlatform().toast('地址已保存')
      await getPlatform().navigateBack()
    } catch (err) {
      const parsed = firstFieldError(err)
      this.setData({ fieldError: parsed.field, errorText: parsed.message })
    } finally {
      this.setData({ submitting: false })
    }
  },
})
