// Iris – the logo: a faceted gem (the body of the sphere of the theme "Reactor", seen from above) with one ring.
// The only source of its shape; colors: the classes .gf0–.gf4 and .gring in css/base.css (they follow the accent color).
// Used by: header (every <svg data-logo>), startup animation, spinners. remote.html and icon.png have a copy.
(function () {
  function hexagon(r) {
    return [0, 1, 2, 3, 4, 5].map(function (i) {
      var a = (Math.PI / 180) * (60 * i - 90);
      return [r * Math.cos(a), r * Math.sin(a)];
    });
  }
  function points(list) {
    return list
      .map(function (p) {
        return p[0].toFixed(1) + ',' + p[1].toFixed(1);
      })
      .join(' ');
  }
  var V = hexagon(35),
    B = hexagon(21).filter(function (p, i) {
      return i % 2 === 0;
    });
  // [shade, corners]: the front face, then three faces around each of its corners
  var FACES = [[1, B]];
  [0, 1, 2].forEach(function (i) {
    var k = 2 * i,
      j = (i + 1) % 3;
    FACES.push(
      [[0, 3, 3][i], [B[i], V[(k + 5) % 6], V[k]]],
      [[0, 2, 4][i], [B[i], V[k], V[(k + 1) % 6]]],
      [[2, 4, 3][i], [B[i], V[(k + 1) % 6], B[j]]]
    );
  });
  // one half of the ring: sweep from the left end (back, behind the gem) or from the right end (front)
  function ring(from) {
    return (
      '<g class="gorbit"><path class="gring" pathLength="1" d="M' + from + ',0 A50,14 0 0 1 ' + -from + ',0" transform="rotate(-20)"/></g>'
    );
  }
  // content of an <svg>; its viewBox is centered on 0,0 (the logo is about 100 wide and 70 high)
  function inner() {
    return (
      ring(-50) +
      '<g class="ggem">' +
      FACES.map(function (f, n) {
        return '<polygon class="gf' + f[0] + '" style="--n:' + n + '" points="' + points(f[1]) + '"/>';
      }).join('') +
      '</g>' +
      ring(50)
    );
  }
  // only the outline, for the bright "neon" core of the startup animation "Legacy"
  function outline() {
    return '<polygon points="' + points(V) + '"/><polygon points="' + points(B) + '"/>';
  }
  Iris.logo = { inner: inner, outline: outline };
  Array.prototype.forEach.call(document.querySelectorAll('svg[data-logo]'), function (s) {
    s.innerHTML = inner();
  });
})();
