# 首页漂流地图数据

[城市中心](city-centers.ts)与[投影及航线](index.ts)由 Web 和微信小程序共用。底图只表达地点与旅程的大致空间关系，未绘制行政边界。只以公开城市名查表，浏览器和小程序无需定位权限、地图密钥或在线地理编码请求。

## 公开城市中心

与 [V004 地区表](../../backend/api/src/main/resources/db/migration/V004__regions_and_addresses.sql) 的 394 个城市名逐条对应。坐标按东经、北纬排列，保留三位小数。城市驻地与几何中心可能不同。不同来源使用的坐标系也有小幅偏差，适合城市级示意，不能用于地址定位或导航。

| 数据 | 取用与处理 |
| --- | --- |
| [AreaCity 2025.251231.260403](https://github.com/xiangyuecn/AreaCity-JsSpider-StatsGov/releases/tag/2025.251231.260403) | 从 `ok_geo.csv` 的 `geo` 字段提取 371 个 GCJ-02 中心点，按项目名匹配，重庆采用直辖市中心。MIT 许可见下文。 |
| [GeoNames](https://www.geonames.org/export/) · [TW 数据](https://download.geonames.org/export/dump/TW.zip) | 选取 22 个台湾地区市、县驻地的经纬度，统一名称及精度。© GeoNames，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。 |
| [草湖镇](https://mapcarta.com/zh/N11058064108) | 草湖采用镇中心近似位置，取整至三位小数。© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，[ODbL](https://opendatacommons.org/licenses/odbl/1-0/)。 |

新增地区时，在 `CITY_CENTERS` 中用业务城市名增加一条有来源的中心点，补记出处。有明确对应关系的全称写入 `CITY_ALIASES`。保留“海南州”与“海南”的区别。缺少映射就跳过该点及相邻航段，不猜测同名地区、不按字符串生成点位，也不把缺失站前后的地点直接相连。若业务将来允许同名城市，需要改用地区编码或省市组合键。

## 底图配准

- “青瓷金线”底图以象牙白陆地、青瓷色海面和金色海岸线呈现。远海仅保留两条装饰线，海岸、湖泊、河流使用 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 公共领域 1:1000 万自然地理数据。
- 两端均使用同一范围的等距经纬网格，左上角为东经 45°、北纬 72°，右下角为东经 165°、南纬 3°。逻辑尺寸 2400 × 1800，横坐标为 `(经度 - 45) × 20`，纵坐标为 `(72 - 纬度) × 24`。全国全景框为东经 73° 至 136°、北纬 3° 至 54°，外围保留海陆轮廓以适应宽屏和移动端。
- [矢量底图](celadon.ts)由 Web 与微信小程序共用。按屏幕像素密度重绘当前视野，主岸线固定为 0.8 个逻辑像素。小岛只填色，投影面积不足 1.2 平方像素的轮廓省略。页面上的纸船和标点独立绘制。Web 使用独立画布，小程序使用离屏缓存，缩放或平移后重绘。
- [Web](../../frontend/web/public/art/celadon.jpg) 和[小程序](../../frontend/miniprogram/src/assets/celadon.jpg) 的 1600 × 1200 静态图只用于没有漂流书的页面。互动地图使用 [celadon-data.ts](celadon-data.ts) 中的离线矢量数据。
- 更新海陆数据时，把 Natural Earth 的 `ne_10m_land.geojson`、`ne_10m_lakes.geojson`、`ne_10m_rivers_lake_centerlines.geojson` 分别保存为临时目录内的 `land-10.json`、`lakes-10.json`、`rivers-10.json`，在工程根目录执行 `node packages/client-core/generate-celadon.mjs <目录>`。脚本按上文投影简化并以 1/16 逻辑单位编码坐标差。投影范围有变更时同步修改脚本与城市投影。
- 运行 `pnpm check` 检查地区覆盖、点位唯一性、全景范围、未知站点与航段。新增地区迁移时同步扩展 [覆盖用例](index.test.ts) 的来源。执行 [前端验收](../../frontend/功能说明.md#首页漂流地图)，在不同宽度下对照喀什、大兴安岭、三沙和苏杭短途，检查缩放与全景复位。

## AreaCity 许可

MIT License

Copyright (c) 2019 xiangyuecn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
