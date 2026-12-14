import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

/* ───────────── Ajuste aqui ───────────── */
const BRAND = "Nexus Hub"; // nome comercial (duas palavras: a 2ª ganha destaque no logo)
const [BRAND_A, BRAND_B] = BRAND.split(" ");
const CTA_HREF = "/cadastro";
const LOGIN_HREF = "/login";
const TRIAL_NOTE = "Teste grátis. Sem cartão de crédito."; // confirme a regra real do teste
/* ─────────────────────────────────────── */

/* Fotos do Unsplash (licença livre, uso comercial permitido).
   Em produção, baixe e hospede em /public/img para não depender do CDN deles. */
const unsplash = (id, w = 1200) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=70&w=${w}`;

const PHOTOS = {
  hero: {
    id: "1763038311036-6d18805537e5",
    alt: "Profissional analisando gráficos de vendas em um notebook",
    by: "Apex Virtual Education",
  },
  clinicas: {
    id: "1758691462954-e6fa5005474b",
    alt: "Médica atendendo um paciente em consultório",
    by: "Vitaly Gariev",
  },
  contabilidade: {
    id: "1707902665498-a202981fb5ac",
    alt: "Pessoa trabalhando em uma mesa com calculadora e caderno",
    by: "Jakub Żerdzicki",
  },
  comercio: {
    id: "1612012061228-78e9cb64cc16",
    alt: "Lojista em pé ao lado de uma mesa de madeira em sua loja",
    by: "Piret Ilver",
  },
  industria: {
    id: "1742281692582-3507d7219c33",
    alt: "Operador inspecionando uma máquina industrial em uma fábrica",
    by: "EqualStock",
  },
};

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const btnPrimary = `group inline-flex items-center justify-center gap-2 rounded-md bg-accent px-6 py-3.5 text-base font-semibold text-white transition-all duration-300 hover:-translate-y-0.5 hover:bg-accent-2 hover:shadow-[0_10px_20px_-10px_rgba(4,120,87,0.7)] motion-reduce:transition-colors motion-reduce:hover:translate-y-0 ${focus}`;
const btnGhost = `inline-flex items-center gap-2 text-base font-semibold text-brand underline decoration-line decoration-2 underline-offset-8 transition-colors hover:decoration-accent ${focus}`;

const reduceMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const Arrow = () => (
  <span
    aria-hidden="true"
    className="transition-transform duration-300 group-hover:translate-x-1 motion-reduce:transition-none"
  >
    →
  </span>
);

/* ───────────── Scroll compartilhado (parallax e barra de progresso) ─────────────
   O app trava a rolagem do body, então a landing rola dentro de um wrapper.
   Um único listener (com rAF) avisa quem se inscreveu, sem re-renderizar nada. */
const ScrollCtx = createContext(null);

/* Parallax: move o conteúdo em relação ao pai conforme a rolagem.
   speed > 0 desloca contra a rolagem; < 0 a favor (efeito de profundidade). */
function Parallax({ speed = 0.1, className = "", children }) {
  const ref = useRef(null);
  const ctx = useContext(ScrollCtx);
  useEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent || !ctx || reduceMotion()) return undefined;
    const update = () => {
      const r = parent.getBoundingClientRect();
      const off = r.top + r.height / 2 - window.innerHeight / 2;
      el.style.transform = `translate3d(0, ${(-off * speed).toFixed(1)}px, 0)`;
    };
    update();
    const unsub = ctx.subscribe(update);
    window.addEventListener("resize", update);
    return () => {
      unsub();
      window.removeEventListener("resize", update);
    };
  }, [ctx, speed]);
  return (
    <div ref={ref} className={`will-change-transform ${className}`}>
      {children}
    </div>
  );
}

function ScrollProgress() {
  const ref = useRef(null);
  const ctx = useContext(ScrollCtx);
  useEffect(() => {
    if (!ctx) return undefined;
    return ctx.subscribe((el) => {
      const max = el.scrollHeight - el.clientHeight;
      const p = max > 0 ? el.scrollTop / max : 0;
      if (ref.current) ref.current.style.transform = `scaleX(${p.toFixed(4)})`;
    });
  }, [ctx]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={{ transform: "scaleX(0)" }}
      className="absolute inset-x-0 bottom-[-1px] h-[3px] origin-left bg-accent"
    />
  );
}

/* ───────────── Hook: aparece quando entra na tela ───────────── */
function useInView(threshold = 0.15) {
  const ref = useRef(null);
  const [inView, setInView] = useState(() =>
    typeof window === "undefined" || !window.IntersectionObserver || reduceMotion()
  );
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setInView(true);
          io.disconnect();
        }
      },
      { threshold }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold, inView]);
  return [ref, inView];
}

/* ───────────── Entrada ao rolar (direções e atraso) ───────────── */
const HIDDEN = {
  up: "translate-y-6 opacity-0",
  left: "-translate-x-8 opacity-0",
  right: "translate-x-8 opacity-0",
  scale: "scale-95 opacity-0",
};

function Reveal({ children, className = "", delay = 0, from = "up" }) {
  const [ref, shown] = useInView(0.12);
  return (
    <div
      ref={ref}
      style={{ transitionDelay: shown ? `${delay}ms` : "0ms" }}
      className={`${className} transition duration-700 ease-out motion-reduce:transition-none ${
        shown ? "translate-x-0 translate-y-0 scale-100 opacity-100" : HIDDEN[from]
      }`}
    >
      {children}
    </div>
  );
}

/* ───────────── Contador que sobe ao aparecer ───────────── */
function CountUp({ to, duration = 1200 }) {
  const [ref, inView] = useInView(0.4);
  const [v, setV] = useState(0);
  const semMovimento = reduceMotion();
  useEffect(() => {
    if (!inView || semMovimento) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min((t - t0) / duration, 1);
      setV(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, to, duration, semMovimento]);
  return (
    <span ref={ref} className="tabular-nums">
      {semMovimento ? to : v}
    </span>
  );
}

/* ───────────── Imagem com fallback silencioso ───────────── */
function Img({ photo, w = 1200, className = "", priority = false, sizes, hidden = false }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={unsplash(photo.id, w)}
      srcSet={`${unsplash(photo.id, 640)} 640w, ${unsplash(photo.id, w)} ${w}w`}
      sizes={sizes || "(min-width: 1024px) 560px, 100vw"}
      alt={hidden ? "" : photo.alt}
      aria-hidden={hidden || undefined}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

const Container = ({ children, className = "" }) => (
  <div className={`mx-auto w-full max-w-6xl px-6 md:px-10 ${className}`}>{children}</div>
);

const Eyebrow = ({ children, light }) => (
  <p
    className={`text-sm font-semibold uppercase tracking-[0.14em] ${
      light ? "text-mint" : "text-accent"
    }`}
  >
    {children}
  </p>
);

/* ───────────── Logo: quadrado esmeralda com "N" + nome ───────────── */
function Logo({ size = 38, className = "" }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        aria-hidden="true"
        className="shrink-0 transition-transform duration-300 group-hover/logo:-rotate-6 motion-reduce:transition-none"
      >
        <rect width="40" height="40" rx="11" fill="#047857" />
        <path
          d="M13 28V12L27 28V17.5"
          fill="none"
          stroke="#fff"
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="27" cy="11.2" r="2.5" fill="#6ee7b7" />
      </svg>
      <span className="font-display text-[1.4rem] leading-none tracking-tight">
        <span className="font-bold text-ink">{BRAND_A}</span>{" "}
        <span className="font-medium text-accent">{BRAND_B}</span>
      </span>
    </span>
  );
}

/* ───────────── Cabeçalho ───────────── */
function Header({ scrolled }) {
  const links = [
    ["Como funciona", "#como-funciona"],
    ["Recursos", "#recursos"],
    ["Para quem", "#segmentos"],
    ["Dúvidas", "#duvidas"],
  ];
  return (
    <header
      className={`sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur transition-all duration-300 supports-[backdrop-filter]:bg-paper/85 ${
        scrolled ? "shadow-[0_10px_24px_-18px_rgba(16,32,26,0.45)]" : ""
      }`}
    >
      <Container
        className={`flex items-center justify-between transition-[height] duration-300 motion-reduce:transition-none ${
          scrolled ? "h-14" : "h-16"
        }`}
      >
        <a href="#topo" aria-label={`${BRAND}, ir para o topo`} className={`group/logo rounded-md ${focus}`}>
          <Logo />
        </a>
        <nav aria-label="Principal" className="hidden items-center gap-8 md:flex">
          {links.map(([t, h]) => (
            <a
              key={h}
              href={h}
              className={`relative text-[15px] text-ink-2 transition-colors hover:text-ink after:absolute after:inset-x-0 after:-bottom-1 after:h-0.5 after:origin-left after:scale-x-0 after:bg-accent after:transition-transform after:duration-300 hover:after:scale-x-100 motion-reduce:after:transition-none ${focus}`}
            >
              {t}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-4">
          <Link to={LOGIN_HREF} className={`hidden text-[15px] font-medium text-ink sm:inline ${focus}`}>
            Entrar
          </Link>
          <Link to={CTA_HREF} className={`${btnPrimary} !px-4 !py-2.5 !text-[15px]`}>
            Testar grátis
          </Link>
        </div>
      </Container>
      <ScrollProgress />
    </header>
  );
}

/* ───────────── Funil "ao vivo": um lead percorre as etapas ───────────── */
function PipelineMock() {
  const [stage, setStage] = useState(0);
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setIntro(false), 2400);
    if (reduceMotion()) return () => clearTimeout(t);
    const id = setInterval(() => setStage((s) => (s + 1) % 3), 3200);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, []);

  const cols = [
    { name: "Novos", rows: [["Marcos – Contábil", "WhatsApp"], ["Metalúrgica Rios", "Indicação"]] },
    { name: "Em contato", rows: [["Dra. Helena", "Site"], ["Padaria Central", "WhatsApp"]] },
    { name: "Proposta", rows: [["Grupo Vale Peças", "Indicação"]] },
  ];
  let k = 0;
  return (
    <figure
      className="overflow-hidden rounded-lg border border-line bg-white shadow-[0_1px_2px_rgba(16,32,26,0.06),0_16px_36px_-14px_rgba(16,32,26,0.28)]"
      aria-label="Exemplo ilustrativo do funil de leads"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <span className="text-sm font-semibold text-ink">Funil de vendas</span>
        <span className="flex items-center gap-2 text-xs text-ink-2">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping-soft rounded-full bg-accent motion-reduce:animate-none" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
          </span>
          Exemplo ilustrativo
        </span>
      </div>
      <div className="grid grid-cols-3 divide-x divide-line" aria-hidden="true">
        {cols.map((c, ci) => {
          const count = c.rows.length + (ci === stage ? 1 : 0);
          return (
            <div key={c.name} className="min-h-[13rem] p-3">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-2">{c.name}</span>
                <span className="text-xs tabular-nums text-ink-2">{count}</span>
              </div>
              <ul className="space-y-2">
                {ci === stage && (
                  <li
                    key={`live-${stage}`}
                    style={{ animationDelay: intro ? "600ms" : "0ms" }}
                    className="animate-rise rounded border border-accent bg-emerald-50 px-2.5 py-2 shadow-[0_6px_14px_-8px_rgba(4,120,87,0.6)] motion-reduce:animate-none"
                  >
                    <p className="truncate text-[13px] font-semibold text-ink">Clínica Aurora</p>
                    <p className="text-xs text-accent">Site · novo contato</p>
                  </li>
                )}
                {c.rows.map(([nome, origem]) => {
                  const delay = 800 + 110 * k++;
                  return (
                    <li
                      key={nome}
                      style={{ animationDelay: `${delay}ms` }}
                      className="animate-rise rounded border border-line bg-paper px-2.5 py-2 motion-reduce:animate-none"
                    >
                      <p className="truncate text-[13px] font-medium text-ink">{nome}</p>
                      <p className="text-xs text-ink-2">{origem}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

/* ───────────── Hero ───────────── */
function Hero() {
  const d = (ms) => ({ animationDelay: `${ms}ms` });
  const a = "animate-rise motion-reduce:animate-none";
  const line = "block animate-line motion-reduce:animate-none";
  return (
    <section id="topo" className="border-b border-line">
      <Container className="grid items-center gap-14 py-14 md:py-20 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-6 lg:pr-6">
          <div className={a} style={d(0)}>
            <Eyebrow>CRM para captar e acompanhar leads</Eyebrow>
          </div>
          <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.05] tracking-tight text-ink sm:text-6xl">
            <span className="block overflow-hidden pb-[0.14em]">
              <span className={line} style={d(100)}>
                Todo lead que chega,
              </span>
            </span>
            <span className="block overflow-hidden pb-[0.14em]">
              <span className={line} style={d(240)}>
                com dono e{" "}
                <span className="relative text-accent">
                  próximo passo.
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[0.07em] origin-left animate-draw rounded-full bg-accent/35 motion-reduce:animate-none"
                    style={d(1000)}
                  />
                </span>
              </span>
            </span>
          </h1>
          <p className={`${a} mt-6 max-w-[46ch] text-lg leading-relaxed text-ink-2`} style={d(380)}>
            Reúna os contatos do site, do WhatsApp e das indicações num só funil. Veja quem atender hoje, quem está
            esperando proposta e o que já fechou.
          </p>
          <div className={`${a} mt-9 flex flex-wrap items-center gap-x-8 gap-y-4`} style={d(520)}>
            <Link to={CTA_HREF} className={btnPrimary}>
              Fazer teste gratuito <Arrow />
            </Link>
            <a href="#como-funciona" className={btnGhost}>
              Ver como funciona
            </a>
          </div>
          <p className={`${a} mt-4 text-sm text-ink-2`} style={d(620)}>
            {TRIAL_NOTE}
          </p>
        </div>

        <div className="lg:col-span-6">
          {/* Foto com parallax interno: a imagem anda mais devagar que a moldura */}
          <div className="animate-photo motion-reduce:animate-none">
            <div className="relative aspect-[16/10] overflow-hidden rounded-lg bg-paper-2">
              <Parallax speed={0.14} className="absolute inset-x-0 -inset-y-[14%]">
                <Img photo={PHOTOS.hero} w={1200} priority className="h-full w-full object-cover" />
              </Parallax>
            </div>
          </div>
          {/* O funil flutua em outra velocidade, criando profundidade */}
          <Parallax speed={-0.05} className="relative z-10 -mt-20 ml-5 sm:ml-14">
            <div className={a} style={d(550)}>
              <div className="animate-float motion-reduce:animate-none">
                <PipelineMock />
              </div>
            </div>
          </Parallax>
        </div>
      </Container>
    </section>
  );
}

/* ───────────── Faixa em movimento (segmentos atendidos) ───────────── */
function Marquee() {
  const items = [
    "Clínicas e consultórios",
    "Escritórios de contabilidade",
    "Empresas comerciais",
    "Indústrias",
    "Captação de leads",
    "Funil de vendas",
    "Retorno no prazo",
  ];
  const row = (hidden) => (
    <ul aria-hidden={hidden || undefined} className="flex shrink-0 items-center gap-10 pr-10">
      {items.map((t) => (
        <li
          key={t}
          className="flex items-center gap-10 whitespace-nowrap text-sm font-medium uppercase tracking-[0.14em] text-ink-2"
        >
          {t}
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="group overflow-hidden border-b border-line bg-paper py-4">
      <div className="flex w-max animate-marquee group-hover:[animation-play-state:paused] motion-reduce:animate-none">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

/* ───────────── Problema (lista editorial, sem cards) ───────────── */
function Problem() {
  const items = [
    ["O contato chega por três lugares", "Formulário do site, WhatsApp e indicação. Cada um vive numa ferramenta diferente."],
    ["Ninguém sabe quem ficou de responder", "Sem dono definido, o lead espera, esfria e vai para o concorrente."],
    ["A proposta sai e some", "Sem lembrete de retorno, o acompanhamento depende da memória de alguém."],
  ];
  return (
    <section className="bg-paper-2">
      <Container className="grid gap-12 py-20 md:py-28 lg:grid-cols-12">
        <Reveal from="left" className="lg:col-span-5">
          <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Quase toda venda perdida começa com um contato sem resposta.
          </h2>
        </Reveal>
        <div className="lg:col-span-6 lg:col-start-7">
          <ol className="divide-y divide-line border-y border-line">
            {items.map(([t, d], i) => (
              <li key={t}>
                <Reveal from="right" delay={i * 140}>
                  <div className="grid grid-cols-[3rem_1fr] gap-2 py-6">
                    <span className="font-display text-2xl text-accent">{i + 1}</span>
                    <div>
                      <h3 className="text-lg font-semibold">{t}</h3>
                      <p className="mt-1.5 max-w-[60ch] leading-relaxed text-ink-2">{d}</p>
                    </div>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </section>
  );
}

/* ───────────── Recursos: linhas alternadas e assimétricas ───────────── */
function Panel({ title, children }) {
  return (
    <div
      aria-hidden="true"
      className="rounded-lg border border-line bg-white shadow-[0_1px_2px_rgba(16,32,26,0.05)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_34px_-18px_rgba(16,32,26,0.4)] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="border-b border-line px-4 py-3 text-sm font-semibold">{title}</div>
      <div className="p-4">{children}</div>
    </div>
  );
}

const Row = ({ left, right, strong }) => (
  <div className="flex items-center justify-between border-b border-dashed border-line py-2.5 last:border-0">
    <span className={`text-sm ${strong ? "font-semibold text-ink" : "text-ink"}`}>{left}</span>
    <span className={`text-sm ${strong ? "font-semibold text-accent" : "text-ink-2"}`}>{right}</span>
  </div>
);

/* Barras do funil que crescem quando aparecem */
function FunnelBars() {
  const [ref, inView] = useInView(0.3);
  const stages = [
    ["Novo", 12, 100],
    ["Em contato", 8, 67],
    ["Proposta enviada", 5, 42],
    ["Fechado", 3, 25],
  ];
  return (
    <div ref={ref} className="space-y-3.5">
      {stages.map(([name, n, pct], i) => (
        <div key={name}>
          <div className="mb-1.5 flex justify-between text-sm">
            <span className={i === 3 ? "font-semibold text-ink" : "text-ink"}>{name}</span>
            <span className={i === 3 ? "font-semibold text-accent" : "text-ink-2"}>
              <CountUp to={n} /> leads
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-paper-2">
            <div
              style={{ width: inView ? `${pct}%` : "0%", transitionDelay: `${i * 140}ms` }}
              className={`h-full rounded-full transition-[width] duration-1000 ease-out motion-reduce:transition-none ${
                i === 3 ? "bg-brand" : "bg-accent"
              }`}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Features() {
  const features = [
    {
      id: "captacao",
      title: "Os contatos entram sozinhos no funil",
      text: "Formulário do site, link de WhatsApp e cadastro manual caem na mesma lista, já com a origem registrada. Você descobre qual canal traz clientes de verdade.",
      mock: (
        <Panel title="Leads por origem · exemplo">
          <Row left="Formulário do site" right={<CountUp to={48} />} />
          <Row left="WhatsApp" right={<CountUp to={31} />} />
          <Row left="Indicação" right={<CountUp to={17} />} />
          <Row left="Cadastro manual" right={<CountUp to={9} />} />
        </Panel>
      ),
    },
    {
      id: "funil",
      title: "Um funil que a equipe inteira entende",
      text: "Arraste o lead de uma etapa para outra. Cada um tem responsável, valor estimado e histórico de conversas, e ninguém precisa perguntar “e aquele cliente?”.",
      mock: (
        <Panel title="Etapas · exemplo">
          <FunnelBars />
        </Panel>
      ),
    },
    {
      id: "followup",
      title: "Lembretes para não esquecer o retorno",
      text: "Marque quando falar de novo com cada lead. Na manhã seguinte, a lista de hoje mostra o que precisa de atenção, do mais antigo ao mais recente.",
      mock: (
        <Panel title="Para hoje · exemplo">
          <Row left="Ligar para Dra. Helena" right="09:30" />
          <Row left="Enviar proposta – Vale Peças" right="11:00" />
          <Row
            left="Cobrar retorno – Marcos"
            strong
            right={
              <span className="inline-flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping-soft rounded-full bg-accent motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                </span>
                atrasado
              </span>
            }
          />
        </Panel>
      ),
    },
  ];
  return (
    <section id="recursos" className="scroll-mt-16">
      <Container className="py-20 md:py-28">
        <Reveal className="max-w-2xl">
          <Eyebrow>Recursos</Eyebrow>
          <h2 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            O básico bem feito, sem tela cheia de botões.
          </h2>
        </Reveal>
        <div className="mt-14 space-y-16 md:space-y-24">
          {features.map((f, i) => (
            <div key={f.id} className="grid items-center gap-8 lg:grid-cols-12 lg:gap-10">
              <Reveal
                from={i % 2 ? "right" : "left"}
                className={`lg:col-span-5 ${i % 2 ? "lg:order-2 lg:col-start-8" : ""}`}
              >
                <h3 className="font-display text-2xl font-semibold leading-snug sm:text-3xl">{f.title}</h3>
                <p className="mt-4 max-w-[52ch] leading-relaxed text-ink-2">{f.text}</p>
              </Reveal>
              <Reveal
                from={i % 2 ? "left" : "right"}
                delay={150}
                className={`lg:col-span-6 ${i % 2 ? "lg:order-1" : "lg:col-start-7"}`}
              >
                {f.mock}
              </Reveal>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ───────────── Módulos do sistema (baseado nas rotas do app) ───────────── */
function Modules() {
  const items = [
    ["Contatos", "Pessoas e empresas num só cadastro, com o histórico de cada conversa."],
    ["Negócios", "O funil de vendas com etapas, responsável e valor de cada oportunidade."],
    ["Tarefas", "Retornos e lembretes por responsável, com o que vence hoje em primeiro lugar."],
    ["Produtos", "O catálogo do que você vende, para montar cada negociação."],
    ["Relatórios", "De onde vêm os leads e quanto cada etapa do funil converte."],
    ["Equipe", "Usuários da empresa, com permissões de administrador onde precisar."],
  ];
  return (
    <section className="border-t border-line bg-paper-2">
      <Container className="grid gap-10 py-20 md:py-24 lg:grid-cols-12">
        <Reveal from="left" className="lg:col-span-4">
          <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            O que vem dentro do sistema
          </h2>
        </Reveal>
        <div className="lg:col-span-7 lg:col-start-6">
          <dl className="divide-y divide-line border-y border-line">
            {items.map(([t, d], i) => (
              <Reveal key={t} delay={i * 80}>
                <div className="group grid gap-1 py-4 sm:grid-cols-[9rem_1fr] sm:gap-6">
                  <dt className="font-semibold text-brand transition-transform duration-300 group-hover:translate-x-1.5 motion-reduce:transition-none">
                    {t}
                  </dt>
                  <dd className="leading-relaxed text-ink-2">{d}</dd>
                </div>
              </Reveal>
            ))}
          </dl>
        </div>
      </Container>
    </section>
  );
}

/* ───────────── Segmentos (abas acessíveis + foto com parallax) ───────────── */
const segments = [
  {
    id: "clinicas",
    name: "Clínicas e consultórios",
    photo: PHOTOS.clinicas,
    title: "Quem pediu horário e ainda não foi confirmado",
    text: "Registre cada pedido de consulta vindo do site ou do WhatsApp, acompanhe quem já foi respondido e lembre a recepção de retornar para quem não confirmou.",
    points: ["Origem de cada paciente novo", "Retorno programado após orçamento de procedimento", "Recepção e médicos veem o mesmo funil"],
  },
  {
    id: "contabilidade",
    name: "Escritórios de contabilidade",
    photo: PHOTOS.contabilidade,
    title: "Propostas de abertura e troca de contador em dia",
    text: "Controle cada empresa interessada, da primeira conversa à proposta aceita, e saiba quais propostas estão paradas há mais de uma semana.",
    points: ["Etapas pensadas para proposta e contrato", "Histórico de conversas por empresa", "Aviso de proposta sem resposta"],
  },
  {
    id: "comercio",
    name: "Empresas comerciais",
    photo: PHOTOS.comercio,
    title: "Orçamentos que não ficam perdidos no WhatsApp",
    text: "Centralize pedidos de orçamento, atribua cada um a um vendedor e acompanhe o que foi enviado, negociado e fechado.",
    points: ["Um responsável por orçamento", "Valor estimado por negociação", "Vendas fechadas por vendedor"],
  },
  {
    id: "industria",
    name: "Indústrias",
    photo: PHOTOS.industria,
    title: "Ciclos de venda longos, com várias conversas",
    text: "Mantenha o histórico de reuniões, amostras e cotações de cada cliente, para que a retomada seja rápida mesmo meses depois.",
    points: ["Histórico completo por cliente", "Lembretes para ciclos longos", "Representantes no mesmo funil"],
  },
];

function Segments() {
  const [active, setActive] = useState(0);
  const refs = useRef([]);
  const onKey = (e) => {
    let n = null;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") n = (active + 1) % segments.length;
    if (e.key === "ArrowUp" || e.key === "ArrowLeft") n = (active - 1 + segments.length) % segments.length;
    if (n !== null) {
      e.preventDefault();
      setActive(n);
      refs.current[n]?.focus();
    }
  };
  const s = segments[active];
  return (
    <section id="segmentos" className="scroll-mt-16 bg-brand text-white">
      <Container className="py-20 md:py-28">
        <Reveal className="max-w-2xl">
          <Eyebrow light>Para quem é</Eyebrow>
          <h2 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            O mesmo funil, ajustado ao jeito do seu negócio.
          </h2>
        </Reveal>
        <div className="mt-12 grid gap-10 lg:grid-cols-12">
          <Reveal
            from="left"
            className="lg:col-span-4"
          >
            <div
              role="tablist"
              aria-label="Segmentos atendidos"
              aria-orientation="vertical"
              onKeyDown={onKey}
              className="flex gap-2 overflow-x-auto lg:flex-col lg:gap-0 lg:overflow-visible lg:border-t lg:border-white/20"
            >
              {segments.map((x, i) => (
                <button
                  key={x.id}
                  ref={(el) => (refs.current[i] = el)}
                  role="tab"
                  id={`tab-${x.id}`}
                  aria-selected={active === i}
                  aria-controls={`panel-${x.id}`}
                  tabIndex={active === i ? 0 : -1}
                  onClick={() => setActive(i)}
                  className={`group relative flex shrink-0 items-center justify-between gap-4 whitespace-nowrap border-b-2 px-1 py-3 text-left text-lg transition-all duration-300 lg:border-b lg:border-white/20 lg:py-5 ${
                    active === i
                      ? "border-mint font-semibold text-white lg:pl-3"
                      : "border-transparent text-white/70 hover:text-white lg:hover:pl-2"
                  } focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint`}
                >
                  {x.name}
                  <span
                    aria-hidden="true"
                    className={`hidden text-mint transition-all duration-300 lg:inline ${
                      active === i ? "translate-x-0 opacity-100" : "-translate-x-2 opacity-0"
                    }`}
                  >
                    →
                  </span>
                </button>
              ))}
            </div>
          </Reveal>

          <Reveal
            from="right"
            delay={120}
            className="lg:col-span-7 lg:col-start-6"
          >
            <div role="tabpanel" id={`panel-${s.id}`} aria-labelledby={`tab-${s.id}`}>
              {/* Todas as fotos ficam montadas e trocam por opacidade: sem piscar */}
              <div className="relative aspect-[16/9] overflow-hidden rounded-lg bg-white/10">
                <Parallax speed={0.1} className="absolute inset-x-0 -inset-y-[10%]">
                  {segments.map((x, i) => (
                    <Img
                      key={x.id}
                      photo={x.photo}
                      w={1100}
                      hidden={active !== i}
                      sizes="(min-width: 1024px) 640px, 100vw"
                      className={`absolute inset-0 h-full w-full object-cover transition-all duration-700 ease-out motion-reduce:transition-none ${
                        active === i ? "scale-100 opacity-100" : "scale-110 opacity-0"
                      }`}
                    />
                  ))}
                </Parallax>
              </div>
              <div key={s.id} className="animate-fade motion-reduce:animate-none">
                <h3 className="mt-8 font-display text-2xl font-semibold leading-snug sm:text-3xl">{s.title}</h3>
                <p className="mt-4 max-w-[58ch] text-lg leading-relaxed text-white/85">{s.text}</p>
                <ul className="mt-6 max-w-[58ch] divide-y divide-white/20 border-y border-white/20">
                  {s.points.map((p, i) => (
                    <li
                      key={p}
                      style={{ animationDelay: `${150 + i * 110}ms` }}
                      className="flex animate-rise gap-3 py-3.5 text-white motion-reduce:animate-none"
                    >
                      <span aria-hidden="true" className="text-mint">
                        ✓
                      </span>
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Reveal>
        </div>
      </Container>
    </section>
  );
}

/* ───────────── Como funciona (linha que se desenha) ───────────── */
function HowItWorks() {
  const [ref, inView] = useInView(0.25);
  const steps = [
    ["Crie a conta e escolha as etapas", "Use o funil pronto para o seu segmento ou monte o seu em poucos minutos."],
    ["Conecte o site e o WhatsApp", "Cole o formulário no site e use o link de contato. Os leads passam a chegar sozinhos."],
    ["Acompanhe o dia pela lista de hoje", "Abra o sistema e veja quem responder primeiro. Sem planilha para atualizar."],
  ];
  return (
    <section id="como-funciona" className="scroll-mt-16 border-b border-line">
      <Container className="py-20 md:py-28">
        <Reveal>
          <h2 className="max-w-2xl font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Do cadastro ao primeiro lead no funil, em uma tarde.
          </h2>
        </Reveal>
        <div ref={ref} className="relative mt-14">
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-px origin-left bg-ink transition-transform duration-[1400ms] ease-out motion-reduce:transition-none ${
              inView ? "scale-x-100" : "scale-x-0"
            }`}
          />
          <ol className="grid md:grid-cols-3">
            {steps.map(([t, d], i) => (
              <li
                key={t}
                className="border-b border-line py-8 md:border-b-0 md:pr-8 md:[&:not(:first-child)]:border-l md:[&:not(:first-child)]:pl-8"
              >
                <Reveal delay={i * 220}>
                  <span className="inline-block font-display text-5xl text-accent transition-transform duration-500 hover:-translate-y-1 motion-reduce:transition-none">
                    {i + 1}
                  </span>
                  <h3 className="mt-4 text-lg font-semibold">{t}</h3>
                  <p className="mt-2 max-w-[38ch] leading-relaxed text-ink-2">{d}</p>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </section>
  );
}

/* ───────────── FAQ (details/summary: semântico e sem JS) ───────────── */
function Faq() {
  const qs = [
    ["Preciso instalar alguma coisa?", "Não. O sistema funciona no navegador, no computador ou no celular."],
    ["Quantas pessoas da equipe podem usar?", "Ajuste esta resposta conforme o seu plano. Explique aqui limites de usuários e leads."],
    ["Consigo trazer minha planilha de contatos?", "Ajuste conforme o produto: informe se há importação de planilha (CSV/Excel) e como funciona."],
    ["O que acontece quando o teste termina?", "Ajuste conforme a regra real: explique se a conta é pausada, se há plano gratuito e como contratar."],
  ];
  return (
    <section id="duvidas" className="scroll-mt-16">
      <Container className="grid gap-10 py-20 md:py-28 lg:grid-cols-12">
        <Reveal from="left" className="lg:col-span-4">
          <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Dúvidas comuns
          </h2>
        </Reveal>
        <Reveal from="right" delay={120} className="lg:col-span-7 lg:col-start-6">
          <div className="divide-y divide-line border-y border-line">
            {qs.map(([q, a]) => (
              <details key={q} className="group py-5">
                <summary
                  className={`flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-semibold transition-colors hover:text-accent [&::-webkit-details-marker]:hidden ${focus}`}
                >
                  {q}
                  <span
                    aria-hidden="true"
                    className="text-2xl font-normal text-accent transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 max-w-[60ch] animate-fade leading-relaxed text-ink-2 motion-reduce:animate-none">{a}</p>
              </details>
            ))}
          </div>
        </Reveal>
      </Container>
    </section>
  );
}

/* ───────────── CTA final (com o "N" gigante em parallax) + rodapé ───────────── */
function BigMark() {
  return (
    <svg width="440" height="440" viewBox="0 0 40 40" aria-hidden="true" fill="none">
      <rect x="1" y="1" width="38" height="38" rx="10" stroke="#fff" strokeOpacity="0.1" strokeWidth="0.5" />
      <path
        d="M13 28V12L27 28V17.5"
        stroke="#fff"
        strokeOpacity="0.1"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="27" cy="11.2" r="2.5" fill="#6ee7b7" fillOpacity="0.35" />
    </svg>
  );
}

function FinalCta() {
  return (
    <section className="relative overflow-hidden bg-brand text-white">
      <Parallax speed={0.18} className="pointer-events-none absolute -right-16 top-1/2 hidden -translate-y-1/2 lg:block">
        <BigMark />
      </Parallax>
      <Container className="relative grid items-end gap-8 py-20 md:py-24 lg:grid-cols-12">
        <Reveal className="lg:col-span-7">
          <h2 className="font-display text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
            Comece a acompanhar seus leads hoje.
          </h2>
        </Reveal>
        <Reveal delay={150} from="scale" className="lg:col-span-4 lg:col-start-9">
          <p className="mb-5 leading-relaxed text-white/80">{TRIAL_NOTE} Cadastre-se e traga seus primeiros contatos.</p>
          <Link
            to={CTA_HREF}
            className="group inline-flex items-center justify-center gap-2 rounded-md bg-mint px-6 py-3.5 text-base font-semibold text-brand transition-all duration-300 hover:-translate-y-0.5 hover:bg-white motion-reduce:transition-colors motion-reduce:hover:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Fazer teste gratuito <Arrow />
          </Link>
        </Reveal>
      </Container>
    </section>
  );
}

function Footer() {
  const credits = [...new Set(Object.values(PHOTOS).map((p) => p.by))].join(", ");
  return (
    <footer className="border-t border-line">
      <Container className="flex flex-col justify-between gap-3 py-8 text-sm text-ink-2 sm:flex-row">
        <Logo size={30} className="group/logo !gap-2 text-base" />
        <div className="sm:text-right">
          <p>
            © {new Date().getFullYear()} {BRAND}. Todos os direitos reservados.
          </p>
          <p className="mt-1 text-xs">Fotos: {credits}, via Unsplash.</p>
        </div>
      </Container>
    </footer>
  );
}

/* O app usa overflow:hidden em html/body/#root. O wrapper abaixo cria o
   próprio scroll da landing sem mexer no resto do sistema. */
export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const listeners = useRef(new Set());
  const ticking = useRef(false);
  const ctx = useMemo(
    () => ({
      subscribe: (fn) => {
        listeners.current.add(fn);
        return () => {
          listeners.current.delete(fn);
        };
      },
    }),
    []
  );

  const onScroll = (e) => {
    const el = e.currentTarget;
    setScrolled(el.scrollTop > 8);
    if (ticking.current) return;
    ticking.current = true;
    requestAnimationFrame(() => {
      ticking.current = false;
      listeners.current.forEach((fn) => fn(el));
    });
  };

  return (
    <ScrollCtx.Provider value={ctx}>
      <div
        onScroll={onScroll}
        className="landing h-full scroll-smooth overflow-y-auto overflow-x-hidden bg-paper font-sans text-ink antialiased motion-reduce:scroll-auto"
      >
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2"
        >
          Ir para o conteúdo
        </a>
        <Header scrolled={scrolled} />
        <main id="conteudo">
          <Hero />
          <Marquee />
          <Problem />
          <Features />
          <Modules />
          <Segments />
          <HowItWorks />
          <Faq />
          <FinalCta />
        </main>
        <Footer />
      </div>
    </ScrollCtx.Provider>
  );
}