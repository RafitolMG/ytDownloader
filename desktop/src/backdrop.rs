//! The horizon grid of the web's `body::before`, projected by hand: a plane
//! 46vh tall and 120% wide, rotated 62° back around its bottom edge and seen
//! through `perspective(360px)`. Lines every 48 px (horizontal) and 64 px
//! (vertical), 2 px thick.

use std::fmt::Write;

const DEPTH: f32 = 360.0;
const TILT: f32 = 62.0;
const ROW: f32 = 48.0;
const COL: f32 = 64.0;
const LINE: f32 = 2.0;

pub struct Grid {
    pub horizontal: String,
    pub vertical: String,
    /// How high the grid reaches on screen, from the bottom.
    pub top: f32,
    /// The mask is solid over the plane's bottom 30%: that share of `top`.
    pub solid: f32,
}

/// `w`, `h`: window size in logical px. Paths are in a box `w` × `top`, y down.
pub fn grid(w: f32, h: f32) -> Grid {
    let (sin, cos) = TILT.to_radians().sin_cos();
    let plane_h = 0.46 * h;
    // Height `y` on the plane → (scale, height on screen).
    let project = |y: f32| {
        let s = DEPTH / (DEPTH + y * sin);
        (s, y * cos * s)
    };
    let (s_top, top) = project(plane_h);
    let cx = w / 2.0;
    let left = -0.6 * w; // plane x of its left edge, from the centre
    let right = 0.6 * w;
    let sy = |v: f32| top - v; // screen height → path y

    let mut horizontal = String::new();
    let mut y = 0.0;
    while y < plane_h {
        let (s0, v0) = project(y);
        let (s1, v1) = project((y + LINE).min(plane_h));
        let _ = write!(
            horizontal,
            "M{:.1} {:.2}L{:.1} {:.2}L{:.1} {:.2}L{:.1} {:.2}Z",
            cx + left * s0, sy(v0), cx + right * s0, sy(v0), cx + right * s1, sy(v1), cx + left * s1, sy(v1)
        );
        y += ROW;
    }

    let mut vertical = String::new();
    let mut x = left;
    while x < right {
        let x1 = x + LINE;
        let _ = write!(
            vertical,
            "M{:.1} {:.2}L{:.1} {:.2}L{:.1} {:.2}L{:.1} {:.2}Z",
            cx + x, sy(0.0), cx + x1, sy(0.0), cx + x1 * s_top, sy(top), cx + x * s_top, sy(top)
        );
        x += COL;
    }
    Grid { horizontal, vertical, top, solid: project(0.3 * plane_h).1 / top }
}

#[cfg(test)]
mod tests {
    #[test]
    fn grid_sits_at_the_bottom() {
        let g = super::grid(1280.0, 820.0);
        assert!(g.top > 80.0 && g.top < 100.0, "{}", g.top);
        assert!(g.horizontal.starts_with('M') && g.vertical.starts_with('M'));
    }
}
