import type { App } from '../main';
import { rem } from './scale';
import { h } from './dom';
import { sfx } from '../audio';
import { hexCenter } from '../world/hex';

interface Step {
  text: string | ((app: App) => string);
  target?: () => HTMLElement | undefined | null;
  done?: (app: App) => boolean;
  button?: string;
  onEnter?: (app: App) => void;
}

export class Tutorial {
  app: App;
  idx = -1;
  el: HTMLElement | null = null;
  private steps: Step[];
  private highlighted: HTMLElement | null = null;

  constructor(app: App) {
    this.app = app;
    if (app.game.state.mode === 'tutorial') { this.steps = boardSteps(this); return; }
    const osloPowered = (a: App) => !!a.game.nodeByRef('oslo')?.everPowered;
    this.steps = [
      {
        text: '<b>Velkommen, kraftbygger!</b><br>Kristiania (Oslo) har ikke strøm ennå. La oss gjøre noe med det.<br><br>Dra med venstre musknapp for å flytte kartet, scroll for å zoome og dra med høyre musknapp for å rotere.',
        button: 'Sett i gang!',
        onEnter: (a) => a.world.focusLL(10.6, 59.95, 34),
      },
      {
        text: 'Først trenger vi et kraftverk. Velg <b>Elvekraftverk</b> i verktøylinja (eller trykk <span class="kbd">1</span>).',
        target: () => this.app.hud.toolButton('plant:river'),
        done: (a) => a.tools.mode.kind === 'plant' && a.tools.mode.t === 'river',
      },
      {
        text: 'Kartet viser nå <b>elvene</b>. Elvekraftverk må bygges på en elv, og grønne og turkise felt har mest fall – der gir kraftverket mest.<br><br>De <b>lysende ringene</b> markerer gode fossefall som en 22 kV-linje når fram til fra Kristiania. Klikk på en av dem for å bygge.',
        done: (a) => a.game.state.nodes.some((n) => n.ptype === 'river'),
      },
      {
        text: 'Kraftverket står der, men strømmen må fraktes. Velg <b>22 kV-linje</b> (<span class="kbd">Z</span>), klikk på kraftverket og deretter på <b>Kristiania</b>.',
        target: () => this.app.hud.toolButton('line:v22'),
        done: (a) => {
          const o = a.game.nodeByRef('oslo');
          return !!o && a.game.state.lines.some((l) => l.a === o.id || l.b === o.id);
        },
      },
      {
        text: 'Det tar tid å bygge. Start klokka med <b>▶</b> (eller <span class="kbd">mellomrom</span>). Du kan alltid pause for å planlegge i ro og mak.',
        target: () => document.querySelector('.speed') as HTMLElement,
        done: (a) => a.speed > 0 || osloPowered(a),
      },
      {
        text: (a) => {
          const g = a.game, o = g.nodeByRef('oslo');
          const need = o ? g.consumerDemand(o, 3, true) : 4;
          const plant = a.game.state.nodes.find((n) => n.ptype === 'river');
          const per = g.riverWinterMW(plant?.quality ?? 0.6);
          const nf = (x: number) => x.toFixed(1).replace('.', ',');
          return `Mens anlegget bygges bør du bygge <b>kraftverk nr. 2</b> – gjerne ved den andre ringen.<br><br>`
            + `Kristiania trenger rundt <b>${nf(need)} MW</b> midt på vinteren, men elvene fryser og hvert elvekraftverk gir da bare rundt <b>${nf(per)} MW</b>. `
            + `Du trenger altså minst <b>${Math.max(2, Math.ceil(need / per))} kraftverk</b> før frosten kommer i november.`;
        },
        done: osloPowered,
      },
      {
        text: '💡 <b>Lyset er tent i Kristiania!</b><br><br>Følg målene i panelet til høyre. Klikk på byer, linjer og kraftverk for detaljer. Hold øye med <b>magasinfylling</b> og <b>leveringssikkerhet</b> i toppen.<br><br>Lykke til!',
        button: 'Tusen takk!',
        onEnter: () => sfx.objective(),
      },
    ];
  }

  start() {
    if (this.app.game.state.flags.tutorialDone) return;
    this.go(0);
  }

  private go(i: number) {
    this.idx = i;
    this.render();
    this.steps[i]?.onEnter?.(this.app);
  }

  skip() {
    this.app.game.state.flags.tutorialDone = true;
    this.clear();
    this.idx = -1;
  }

  /** Siste steg i opplæringsbrettet er fullført */
  private finish() {
    this.skip();
    if (this.app.game.state.mode === 'tutorial') {
      this.app.markTutorialDone();
      this.app.modals.tutorialComplete();
    }
  }

  private clear() {
    this.el?.remove();
    this.el = null;
    this.highlighted?.classList.remove('coach-target');
    this.highlighted = null;
  }

  private render() {
    this.clear();
    const s = this.steps[this.idx];
    if (!s) { this.skip(); return; }
    const btns = h('div', { class: 'btns' },
      this.idx < this.steps.length - 1 ? h('button', { class: 'btn', onclick: () => this.skip() }, 'Hopp over') : null,
      s.button ? h('button', { class: 'btn primary', onclick: () => { sfx.click(); this.next(); } }, s.button) : null,
    );
    const prog = h('span', { class: 'prog' }, h('i', { style: { width: `${((this.idx + 1) / this.steps.length) * 100}%` } }));
    this.el = h('div', { id: 'coach' }, h('div', { class: 'step' }, `Opplæring ${this.idx + 1}/${this.steps.length}`, prog), h('div', { html: typeof s.text === 'function' ? s.text(this.app) : s.text }), btns);
    document.getElementById('hud')!.append(this.el);
    const tgt = s.target?.();
    if (tgt) { tgt.classList.add('coach-target'); this.highlighted = tgt; }
    this.position();
  }

  private position() {
    if (!this.el) return;
    const s = this.steps[this.idx];
    const tgt = s?.target?.();
    // Plasser vinduet ved siden av det det peker på, ellers øverst ved siden av verktøylinja, alltid helt synlig
    const u = rem();
    const W = window.innerWidth, H = window.innerHeight;
    const me = this.el.getBoundingClientRect();
    const bar = document.getElementById('toolbar')?.getBoundingClientRect();
    const top0 = (document.getElementById('topbar')?.getBoundingClientRect().bottom ?? 4 * u) + 1.5 * u;
    let x: number, y: number;
    if (tgt) {
      const r = tgt.getBoundingClientRect();
      // Peker det på noe i verktøylinja, legges vinduet ved siden av hele linja så det ikke dekker andre verktøy
      const inBar = bar && r.left >= bar.left - 1 && r.right <= bar.right + 1;
      if (inBar || r.left < W * 0.2) { x = (inBar ? bar!.right : r.right) + 1.6 * u; y = r.top - 0.6 * u; }
      else { x = r.left - 2.5 * u; y = r.bottom + 1.2 * u; if (y + me.height > H - u) y = r.top - me.height - 1.2 * u; }
    } else {
      x = (bar ? bar.right : 5 * u) + 2 * u;
      y = top0;
    }
    x = Math.min(Math.max(u, x), W - me.width - u);
    y = Math.min(Math.max(top0 - 0.5 * u, y), H - me.height - u);
    this.el.style.left = `${x}px`;
    this.el.style.top = `${y}px`;
    this.el.style.bottom = '';
  }

  next() {
    if (this.idx >= this.steps.length - 1) { this.finish(); return; }
    this.go(this.idx + 1);
  }

  update() {
    if (this.idx < 0) return;
    const s = this.steps[this.idx];
    if (s?.done && s.done(this.app)) { sfx.built(); this.next(); }
    else this.position();
  }
}

const nf = (x: number) => x.toFixed(1).replace('.', ',');
const isWinter = (a: App) => a.game.woy >= 46 || a.game.woy < 10;
const hasLine = (a: App, ref: string) => {
  const n = a.game.nodeByRef(ref);
  return !!n && a.game.state.lines.some((l) => l.a === n.id || l.b === n.id);
};
/** Legg bort verktøyet (linjeverktøyet er fortsatt aktivt etter at en linje er bygd), så et klikk på kartet
 *  velger det man klikker på i stedet for å starte en ny linje. */
const putToolAway = (a: App) => { if (a.tools.mode.kind !== 'none') a.tools.cancel(); };
const reservoir = (a: App) => a.game.state.nodes.find((n) => n.ptype === 'reservoir');

/**
 * Opplæringsbrettet: et lite utsnitt rundt Kongsberg og Skien.
 * Spilleren lærer kraftverk, linjer, tid, nett som binder byer sammen, og årstider/magasin.
 */
function boardSteps(tut: Tutorial): Step[] {
  const app = tut.app;
  return [
    {
      text: '<b>Velkommen til opplæringen!</b><br>Dette lille brettet er et utsnitt av Buskerud og Telemark i 1906. Her er to byer uten strøm: <b>Kongsberg</b> og <b>Skien</b>.<br><br>Dra med venstre musknapp for å flytte kartet, scroll for å zoome og dra med høyre musknapp for å rotere.',
      button: 'Sett i gang!',
    },
    {
      text: 'Alt starter med et kraftverk. Velg <b>Elvekraftverk</b> i verktøylinja (eller trykk <span class="kbd">1</span>).',
      target: () => app.hud.toolButton('plant:river'),
      done: (a) => a.tools.mode.kind === 'plant' && a.tools.mode.t === 'river',
    },
    {
      text: 'Kartet viser nå hvor elvene har mest fall. Grønne og turkise ruter gir mest kraft.<br><br>De <b>lysende ringene</b> er gode steder nær Kongsberg. Klikk på en av dem for å bygge.',
      onEnter: (a) => { const n = a.game.nodeByRef('kongsberg'); if (n) a.world.focusTile(...hexCenter(n.i, n.j), 30); },
      done: (a) => a.game.state.nodes.some((n) => n.ptype === 'river'),
    },
    {
      text: 'Strømmen må fraktes fram. Velg <b>22 kV-linje</b> (<span class="kbd">Z</span>), klikk på kraftverket og deretter på <b>Kongsberg</b>.',
      target: () => app.hud.toolButton('line:v22'),
      done: (a) => hasLine(a, 'kongsberg'),
    },
    {
      text: 'Det tar tid å bygge. Start klokka med <b>▶</b> (eller <span class="kbd">mellomrom</span>). Du kan alltid pause for å planlegge i ro og mak.',
      target: () => document.querySelector('.speed') as HTMLElement,
      done: (a) => a.speed > 0 || !!a.game.nodeByRef('kongsberg')?.everPowered,
    },
    {
      text: 'Kraftverket og linja bygges nå. Fremdriften vises på kartet. Vent til de er ferdige.',
      done: (a) => !!a.game.nodeByRef('kongsberg')?.everPowered,
    },
    {
      text: '💡 <b>Lyset er tent i Kongsberg!</b><br><br>Klikk på <b>Kongsberg</b> for å se hvor mye strøm byen bruker og hvor mye den får.',
      onEnter: (a) => { putToolAway(a); sfx.objective(); },
      done: (a) => a.selection?.node?.ref === 'kongsberg',
    },
    {
      text: (a) => {
        const g = a.game, sk = g.nodeByRef('skien'), ko = g.nodeByRef('kongsberg');
        const need = sk ? g.consumerDemand(sk, g.woy) : 2;
        const spare = g.state.nodes.filter((n) => n.ptype === 'river').reduce((s, n) => s + g.plantAvail(n, g.woy), 0) - (ko?.demand ?? 0);
        return `Panelet viser forbruket. Strømmen må hele tiden dekke det.<br><br>Nå er det <b>Skien</b> sin tur. Skien bruker rundt <b>${nf(need)} MW</b>, mye mer enn Kongsberg, `
          + `og kraftverket ditt har bare rundt <b>${nf(Math.max(0, spare))} MW</b> til overs.<br><br>`
          + 'Bygg først <b>et elvekraftverk til</b> (<span class="kbd">1</span>). Ringene viser gode steder nær Skien.';
      },
      target: () => app.hud.toolButton('plant:river'),
      done: (a) => a.game.state.nodes.filter((n) => n.ptype === 'river').length >= 2,
    },
    {
      text: 'Koble så sammen: bygg en <b>22 kV-linje</b> fra det nye kraftverket til <b>Skien</b>, og en fra Skien til <b>Kongsberg</b>.<br><br>Da henger alt sammen i <b>ett nett</b>, og kraften flyter dit den trengs. Start klokka når linjene er planlagt.',
      target: () => app.hud.toolButton('line:v22'),
      done: (a) => !!a.game.nodeByRef('skien')?.everPowered,
    },
    {
      text: (a) => {
        const g = a.game;
        const rivers = g.state.nodes.filter((n) => n.ptype === 'river' && n.progress >= 1);
        const spare = rivers.reduce((s, n) => s + g.plantStatus(n).spare, 0);
        return '💡 <b>Begge byene har strøm!</b><br><br>Strøm kan ikke lagres i nettet. Kraftverkene produserer derfor bare <b>like mye som byene bruker akkurat nå</b>, '
          + 'og de med kortest vei til forbrukerne kjøres først.'
          + (spare > 0.05 ? ` Akkurat nå har kraftverkene dine <b>${nf(spare)} MW</b> ledig. Det står i <b>reserve</b> til forbruket øker.` : ' Akkurat nå trengs alt kraftverkene dine kan gi.')
          + '<br><br>Klikk på et av <b>kraftverkene</b> for å se hvor mye det produserer, og hvor mye det har ledig.';
      },
      onEnter: (a) => { putToolAway(a); a.game.state.flags.reserveExplained = true; sfx.objective(); },
      done: (a) => a.selection?.node?.kind === 'plant',
    },
    {
      text: (a) => {
        const g = a.game;
        const need = ['kongsberg', 'skien'].reduce((s, r) => { const n = g.nodeByRef(r); return s + (n ? g.consumerDemand(n, 4) : 0); }, 0);
        const rivers = g.state.nodes.filter((n) => n.ptype === 'river');
        const winter = rivers.reduce((s, n) => s + g.riverWinterMW(n.quality ?? 0.6), 0);
        return 'Reserven er nyttig, for <b>vinteren kommer</b>. Da fryser elvene, og elvekraftverkene dine gir bare rundt '
          + `<b>${nf(winter)} MW</b>, mens byene trenger <b>${nf(need)} MW</b>.<br><br>`
          + 'Et <b>magasinkraftverk</b> (<span class="kbd">2</span>) i fjellet samler vann fra snøsmeltingen om våren og bruker det om vinteren. Velg det, bygg ved en av de lysende ringene og koble det til nettet med en linje.';
      },
      target: () => app.hud.toolButton('plant:reservoir'),
      done: (a) => { const r = reservoir(a); return !!r && a.game.linesOf(r.id).length > 0; },
    },
    {
      text: 'Magasinet bygges. Skru opp farten (<b>▶▶</b>) og spol fram til vinteren.<br><br>Følg med på <b>magasinfylling</b> og <b>leveringssikkerhet</b> i toppen av skjermen.',
      target: () => document.querySelector('.speed') as HTMLElement,
      done: (a) => { const r = reservoir(a); return !!r && r.progress >= 1 && isWinter(a); },
    },
    {
      text: '❄️ <b>Vinteren er her.</b> Elvene gir lite, men magasinet tapper av vannet det sparte i sommer, så byene holder lyset.<br><br>Slik henger det sammen: <b>elvekraft</b> er billig, men varierer med årstiden. <b>Magasiner</b> jevner ut, og sparer vannet når det er nok annen kraft. <b>Linjene</b> binder alt sammen i ett nett, og det produseres aldri mer enn det som brukes.',
      button: 'Fullfør opplæringen',
      onEnter: (a) => { a.setSpeed(0); sfx.objective(); },
    },
  ];
}
