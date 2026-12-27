//! What Kit does while out on the screen: walking about, resting, chasing the mouse, being stroked,
//! picked up and dropped. Only rules and numbers, no windows, so it can be tested and works anywhere.
//! Lengths are logical px. `x` is Kit's middle from the left of the screen, `y` the height of Kit's feet
//! above the floor (the top of the taskbar).

/// What Kit is doing; the page draws it (src/island/body.tsx).
#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Act { Walk, Run, Tail, Jump, Fall, Land, Sit, Look, Paw, Happy, Cheer, Yawn, Stretch, Sleep, Held }

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode { Roam, Stay, Home }

/// What's around Kit right now.
#[derive(Clone, Copy)]
pub struct World {
    pub width: f64,
    pub height: f64,
    /// The mouse, measured like Kit. `over`: it's on Kit.
    pub cursor: (f64, f64),
    pub over: bool,
    pub down: bool,
    /// Kit's menu is open: hold still.
    pub menu: bool,
    pub on_battery: bool,
    /// Nobody has touched the PC for a while.
    pub away: bool,
    /// It's late, or a task is running: no running about.
    pub sleepy: bool,
    pub busy: bool,
}

const WALK: f64 = 48.0;
const RUN: f64 = 210.0;
const GRAVITY: f64 = 2200.0;
const FASTEST: f64 = 1300.0;
/// Kit's middle stays this far from the sides.
const SIDE: f64 = 42.0;
/// Pressing and moving less than this is a click, not picking up.
const CLICK: f64 = 5.0;
/// The mouse going over Kit this far within a second is a stroke.
const STROKE: f64 = 45.0;
/// Where the mouse holds Kit: near the top of the head.
const HOLD: f64 = 58.0;

pub struct Brain {
    pub x: f64,
    pub y: f64,
    pub left: bool,
    pub act: Act,
    /// Back in the notch: the window can go.
    pub gone: bool,
    /// Counts up when something happens again that the page should show again (a second click).
    pub beat: u32,
    mode: Mode,
    vx: f64,
    vy: f64,
    /// Seconds left of this act.
    rest: f64,
    target: f64,
    /// Where the button went down, while it's held.
    press: Option<(f64, f64)>,
    lifted: bool,
    last_cursor: (f64, f64),
    /// How far the mouse went over Kit, and for how long it's been counted.
    stroked: (f64, f64),
    was_over: bool,
    chase_in: f64,
    awake_for: f64,
    was_away: bool,
    seed: u64,
}

impl Brain {
    /// Kit drops out of the notch, or, when it starts with the PC, is where it stayed.
    pub fn new(mode: Mode, x: f64, y: f64, seed: u64) -> Self {
        Brain { x, y, left: seed % 2 == 0, act: if y > 0.0 { Act::Fall } else { Act::Sit }, gone: false, beat: 0, mode, vx: 0.0, vy: 0.0, rest: 1.5, target: x,
            press: None, lifted: false, last_cursor: (0.0, 0.0), stroked: (0.0, 0.0), was_over: false, chase_in: 8.0, awake_for: 0.0, was_away: false, seed: seed | 1 }
    }

    pub fn mode(&self) -> Mode { self.mode }

    pub fn set_mode(&mut self, mode: Mode) {
        if self.mode == mode { return; }
        self.mode = mode;
        if mode == Mode::Home {
            (self.press, self.lifted) = (None, false);
            self.start(Act::Jump, 9.0);
        } else if self.y > 0.0 {
            self.vy = 0.0;
            self.start(Act::Fall, 9.0);
        } else {
            self.start(Act::Sit, if mode == Mode::Stay { 6.0 } else { 0.8 });
        }
    }

    /// The left button went down on Kit.
    pub fn press(&mut self, cursor: (f64, f64)) {
        if self.mode != Mode::Home {
            (self.press, self.lifted, self.last_cursor) = (Some(cursor), false, cursor);
        }
    }

    /// Something was finished: jump for joy.
    pub fn cheer(&mut self) {
        if self.mode != Mode::Home && self.y <= 0.0 && self.press.is_none() {
            self.start(Act::Cheer, 4.0);
        }
    }

    /// Kit moves over the screen (rather than in place), so it has to be drawn smoothly.
    pub fn moving(&self) -> bool {
        self.y > 0.0 || self.press.is_some() || matches!(self.act, Act::Walk | Act::Run | Act::Jump | Act::Fall)
    }

    fn start(&mut self, act: Act, rest: f64) {
        (self.act, self.rest) = (act, rest);
        self.beat = self.beat.wrapping_add(1);
    }

    /// 0..1
    fn random(&mut self) -> f64 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 7;
        self.seed ^= self.seed << 17;
        (self.seed >> 11) as f64 / (1u64 << 53) as f64
    }
    fn between(&mut self, a: f64, b: f64) -> f64 { a + self.random() * (b - a) }

    pub fn step(&mut self, dt: f64, w: &World) {
        let moved = (w.cursor.0 - self.last_cursor.0).hypot(w.cursor.1 - self.last_cursor.1);
        let hand = ((w.cursor.0 - self.last_cursor.0) / dt.max(0.001), (w.cursor.1 - self.last_cursor.1) / dt.max(0.001));
        self.last_cursor = w.cursor;
        self.chase_in -= dt;
        let (low, high) = (SIDE, (w.width - SIDE).max(SIDE));

        if self.mode == Mode::Home {
            // A leap back up into the notch.
            self.x += (w.width / 2.0 - self.x) * (dt * 5.0).min(1.0);
            self.vy = 1500.0_f64.min(self.vy.max(500.0) + 2600.0 * dt);
            self.y += self.vy * dt;
            self.gone = self.y > w.height;
            return;
        }
        if let Some(from) = self.press {
            if w.down {
                self.lifted |= (w.cursor.0 - from.0).hypot(w.cursor.1 - from.1) > CLICK;
                if self.lifted {
                    if self.act != Act::Held { self.start(Act::Held, 0.0); }
                    if moved > 1.0 && hand.0.abs() > 60.0 { self.left = hand.0 < 0.0; }
                    self.x = w.cursor.0.clamp(low, high);
                    self.y = (w.cursor.1 - HOLD).clamp(0.0, w.height);
                    // Smoothed, so letting go throws Kit the way the hand was going.
                    let k = (dt * 14.0).min(1.0);
                    self.vx += (hand.0 - self.vx) * k;
                    self.vy += (hand.1 - self.vy) * k;
                }
                return;
            }
            self.press = None;
            if self.lifted {
                self.lifted = false;
                (self.vx, self.vy) = (self.vx.clamp(-900.0, 900.0), self.vy.clamp(-FASTEST, 700.0));
                self.start(Act::Fall, 9.0);
            } else if self.y <= 0.0 {
                (self.vx, self.vy) = (0.0, 0.0);
                self.start(Act::Happy, 1.3);
            }
        }
        // In the air.
        if self.y > 0.0 || self.vy > 0.0 {
            self.vy = (self.vy - GRAVITY * dt).max(-FASTEST);
            self.y = (self.y + self.vy * dt).min(w.height);
            self.x += self.vx * dt;
            if self.x < low || self.x > high {
                self.x = self.x.clamp(low, high);
                self.vx *= -0.4;
            }
            if self.y <= 0.0 && self.vy <= 0.0 {
                (self.y, self.vx, self.vy, self.target) = (0.0, 0.0, 0.0, self.x);
                self.start(Act::Land, 0.45);
            }
            return;
        }
        (self.x, self.vx, self.vy, self.y) = (self.x.clamp(low, high), 0.0, 0.0, 0.0);

        // Stroking: the mouse going back and forth over Kit without a button.
        self.stroked.1 += dt;
        // Arriving doesn't count, however fast.
        let on = w.over && std::mem::replace(&mut self.was_over, w.over);
        if self.stroked.1 > 1.0 || !on || w.down { self.stroked = (0.0, 0.0); } else { self.stroked.0 += moved; }
        if self.stroked.0 > STROKE && self.act != Act::Cheer {
            self.stroked = (0.0, 0.0);
            if self.act == Act::Happy { self.rest = 1.6 } else { self.start(Act::Happy, 1.6) }
        }
        if w.menu {
            if matches!(self.act, Act::Walk | Act::Run | Act::Tail) { self.start(Act::Sit, 1.0); }
            return;
        }
        if w.away != self.was_away {
            self.was_away = w.away;
            if w.away { self.start(Act::Sleep, 1.0) } else if self.act == Act::Sleep { self.start(Act::Stretch, 2.2) }
        }
        if w.away && self.act == Act::Sleep { return; }

        let to_mouse = w.cursor.0 - self.x;
        match self.act {
            Act::Walk => {
                let way = self.target - self.x;
                self.left = way < 0.0;
                // Slowly past the mouse: something to stop and look at.
                if way.abs() <= WALK * dt { self.x = self.target; self.rest = 0.0; } else { self.x += WALK * dt * way.signum(); self.rest = 1.0; }
            }
            Act::Run => {
                self.left = to_mouse < 0.0;
                if to_mouse.abs() < 40.0 {
                    let near = w.cursor.1 < 130.0;
                    self.start(if near { Act::Paw } else { Act::Look }, 1.8);
                } else {
                    self.x = (self.x + RUN * dt * to_mouse.signum()).clamp(low, high);
                    if (self.x == low && self.left) || (self.x == high && !self.left) { self.rest = 0.0; }
                }
            }
            Act::Tail => self.left = (self.rest * 4.5) as i64 % 2 == 0,
            // Sitting, Kit watches the mouse when it's close.
            Act::Sit | Act::Look => {
                let near = to_mouse.abs() < 320.0 && w.cursor.1 < 330.0;
                if near && to_mouse.abs() > 24.0 { self.left = to_mouse < 0.0; }
                self.act = if near { Act::Look } else { Act::Sit };
            }
            _ => {}
        }
        self.awake_for += dt;
        self.rest -= dt;
        if self.rest <= 0.0 { self.next(w); }
    }

    /// What to do after this.
    fn next(&mut self, w: &World) {
        // Slower on battery: every rest is twice as long.
        let slow = if w.on_battery { 2.0 } else { 1.0 };
        match self.act {
            Act::Sleep => { self.awake_for = 0.0; return self.start(Act::Yawn, 1.7); }
            Act::Yawn if self.awake_for < 3.0 => return self.start(Act::Stretch, 2.2),
            Act::Sit | Act::Look | Act::Land => {}
            // Every little thing ends in sitting down for a while.
            _ => { let t = self.between(3.0, 8.0) * slow; return self.start(Act::Sit, t); }
        }
        if w.sleepy || self.awake_for > 150.0 {
            let t = self.between(40.0, 90.0) * slow;
            return self.start(Act::Sleep, t);
        }
        let roam = self.mode == Mode::Roam;
        let to_mouse = (w.cursor.0 - self.x).abs();
        if roam && !w.busy && !w.on_battery && self.chase_in <= 0.0 && w.cursor.1 < 130.0 && to_mouse < 420.0 && self.random() < 0.6 {
            self.chase_in = self.between(25.0, 60.0);
            return self.start(Act::Run, 4.0);
        }
        let dice = self.random();
        if roam && dice < 0.62 {
            let far = self.between(90.0, 460.0) * if self.random() < 0.5 { -1.0 } else { 1.0 };
            let (low, high) = (SIDE, (w.width - SIDE).max(SIDE));
            // Turns round at the side instead of walking into it.
            self.target = if self.x + far < low || self.x + far > high { self.x - far } else { self.x + far }.clamp(low, high);
            self.start(Act::Walk, 1.0);
        } else if dice < 0.72 { self.start(Act::Stretch, 2.2);
        } else if dice < 0.80 { self.start(Act::Yawn, 1.7);
        } else if dice < 0.88 && !w.busy { self.start(Act::Tail, 2.2);
        } else { let t = self.between(4.0, 10.0) * slow; self.start(Act::Sit, t); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: World = World { width: 1920.0, height: 1040.0, cursor: (960.0, 900.0), over: false, down: false, menu: false, on_battery: false, away: false, sleepy: false, busy: false };
    fn run(b: &mut Brain, w: &World, seconds: f64) {
        for _ in 0..(seconds * 60.0) as usize { b.step(1.0 / 60.0, w); }
    }
    fn landed(mode: Mode) -> Brain {
        let mut b = Brain::new(mode, 960.0, 900.0, 7);
        run(&mut b, &W, 2.5);
        assert_eq!(b.y, 0.0);
        b
    }

    #[test]
    fn drops_out_of_the_notch_and_leaps_back() {
        let mut b = Brain::new(Mode::Roam, 960.0, 900.0, 7);
        assert_eq!(b.act, Act::Fall);
        run(&mut b, &W, 1.5);
        assert_eq!(b.y, 0.0);
        b.set_mode(Mode::Home);
        run(&mut b, &W, 2.0);
        assert!(b.gone);
        // Changing your mind on the way up.
        let mut b = landed(Mode::Roam);
        b.set_mode(Mode::Home);
        run(&mut b, &W, 0.3);
        b.set_mode(Mode::Roam);
        run(&mut b, &W, 2.0);
        assert!(!b.gone && b.y == 0.0);
    }

    #[test]
    fn roams_everywhere_but_stays_on_the_screen() {
        for seed in 1..12 {
            let mut b = Brain::new(Mode::Roam, 200.0, 0.0, seed);
            let (mut acts, mut far) = (Vec::new(), 0.0f64);
            for _ in 0..60 * 60 * 10 {
                b.step(1.0 / 60.0, &W);
                assert!((SIDE..=W.width - SIDE).contains(&b.x) && b.y == 0.0, "{} {}", b.x, b.y);
                far = far.max((b.x - 200.0).abs());
                if !acts.contains(&b.act) { acts.push(b.act); }
            }
            for a in [Act::Walk, Act::Sit, Act::Yawn, Act::Stretch, Act::Tail, Act::Sleep] { assert!(acts.contains(&a), "{seed}: no {a:?}"); }
            assert!(far > 200.0, "{seed}: {far}");
        }
    }

    #[test]
    fn stays_where_it_was_put() {
        let mut b = landed(Mode::Stay);
        let x = b.x;
        run(&mut b, &World { cursor: (1000.0, 20.0), ..W }, 600.0);
        assert_eq!(b.x, x);
    }

    #[test]
    fn a_click_strokes_and_a_drag_carries() {
        let mut b = landed(Mode::Stay);
        let on = World { cursor: (960.0, 40.0), over: true, down: true, ..W };
        b.press(on.cursor);
        run(&mut b, &on, 0.1);
        run(&mut b, &World { down: false, ..on }, 0.1);
        assert_eq!((b.act, b.y), (Act::Happy, 0.0));
        b.press(on.cursor);
        run(&mut b, &World { cursor: (500.0, 600.0), ..on }, 0.5);
        assert_eq!((b.act, b.x), (Act::Held, 500.0));
        assert!(b.y > 400.0);
        run(&mut b, &World { cursor: (500.0, 600.0), down: false, ..W }, 2.5);
        assert!(b.y == 0.0 && (b.x - 500.0).abs() < 20.0, "{} {}", b.x, b.y);
        // Thrown hard at the side.
        b.press((500.0, 40.0));
        for i in 0..10 { b.step(1.0 / 60.0, &World { cursor: (500.0 - 60.0 * i as f64, 300.0), ..on }); }
        run(&mut b, &World { down: false, ..W }, 3.0);
        assert!(b.y == 0.0 && b.x >= SIDE);
    }

    #[test]
    fn a_press_released_before_it_was_seen_is_still_a_click() {
        let mut b = landed(Mode::Roam);
        b.press((b.x, 30.0));
        b.step(1.0 / 60.0, &W);
        assert_eq!(b.act, Act::Happy);
    }

    #[test]
    fn stroking_needs_the_mouse_to_move_over_kit() {
        let mut b = landed(Mode::Stay);
        let on = World { cursor: (960.0, 40.0), over: true, ..W };
        run(&mut b, &on, 1.5);
        assert_ne!(b.act, Act::Happy, "resting on Kit isn't stroking");
        for i in 0..40 { b.step(1.0 / 60.0, &World { cursor: (960.0 + if i / 5 % 2 == 0 { 3.0 } else { -3.0 } * (i % 5) as f64, 40.0), ..on }); }
        assert_eq!(b.act, Act::Happy);
    }

    #[test]
    fn chases_the_mouse_but_not_when_busy_or_on_battery() {
        let near = World { cursor: (1200.0, 20.0), ..W };
        let chased = |w: World| (1..20).any(|seed| {
            let mut b = Brain::new(Mode::Roam, 960.0, 0.0, seed);
            (0..60 * 60).any(|_| { b.step(1.0 / 60.0, &w); b.act == Act::Paw })
        });
        assert!(chased(near));
        assert!(!chased(World { busy: true, ..near }));
        assert!(!chased(World { on_battery: true, ..near }));
    }

    #[test]
    fn sleeps_while_you_are_away_and_holds_still_for_its_menu() {
        let mut b = landed(Mode::Roam);
        run(&mut b, &World { away: true, ..W }, 400.0);
        assert_eq!(b.act, Act::Sleep);
        run(&mut b, &W, 0.5);
        assert_eq!(b.act, Act::Stretch);
        let x = b.x;
        run(&mut b, &World { menu: true, ..W }, 60.0);
        assert_eq!(b.x, x);
    }

    #[test]
    fn a_small_screen_is_no_problem() {
        let mut b = Brain::new(Mode::Roam, 10.0, 0.0, 3);
        run(&mut b, &World { width: 60.0, ..W }, 120.0);
        assert_eq!(b.x, SIDE);
    }
}
