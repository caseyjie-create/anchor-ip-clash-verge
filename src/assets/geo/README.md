# Offline route illustration

Public-domain geographic data from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/).

- [1:110m land](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson) polygon rings stored as SVG path coordinates in degrees (longitude, negative latitude).
- [1:50m populated places](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_populated_places.geojson) stored in descending population order as Chinese name, ASCII name, country code, longitude and latitude, rounded to two decimals.

- `regions.json` maps region codes to the display label, name aliases and abbreviated node tags. The selector and the configuration renderer use the same data.

The map illustrates user labels and recognizable node names. It does not locate users or perform network requests.
