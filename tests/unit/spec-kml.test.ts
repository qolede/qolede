// @vitest-environment happy-dom
// KML 2.2 の描き方: 地物の中の指定は共有の指定 (styleUrl) の同じ項目より先。StyleMap の normal の組の中の Style も使う
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const kml = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`;
const pm = (inner: string) => `<Placemark>${inner}<LineString><coordinates>139,35 139.1,35.1</coordinates></LineString></Placemark>`;
const style = (x: string) => (GeoMap.fromKml(kml(x)).features[0] as any).style;
const shared = '<Style id="s"><LineStyle><color>ff0000ff</color><width>5</width></LineStyle></Style>';

describe('KML の描き方', () => {
  test('地物の中の Style と styleUrl は項目ごとに重ねる', () => {
    expect(style(shared + pm('<styleUrl>#s</styleUrl><Style><LineStyle><width>2</width></LineStyle></Style>')))
      .toEqual({ color: '#ff0000', opacity: 1, weight: 2 });
  });
  test('StyleMap の normal の組の中の Style (共有と地物の中)', () => {
    const pair = '<Pair><key>normal</key><Style><LineStyle><color>ff00ff00</color></LineStyle></Style></Pair>';
    expect(style(`<StyleMap id="m">${pair}</StyleMap>` + pm('<styleUrl>#m</styleUrl>'))).toEqual({ color: '#00ff00', opacity: 1 });
    expect(style(pm(`<StyleMap>${pair}</StyleMap>`))).toEqual({ color: '#00ff00', opacity: 1 });
  });
});
