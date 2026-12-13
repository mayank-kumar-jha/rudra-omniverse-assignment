import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";

export const guideSteps = [
  {
    screen: "overview",
    target: "load-demo",
    fallback: "workflow-draft",
    title: "Load two practice drafts",
    description: "Load demo data creates a Facebook draft and an Instagram draft so you can try the workflow without writing a brief.",
  },
  {
    screen: "overview",
    target: "open-workflow-post",
    fallback: "workflow-review",
    title: "Review the copy and photo",
    description: "Open a draft here to check its claims, edit the caption, and add a photo. Approve the finished post in the same panel.",
  },
  {
    screen: "overview",
    target: "workflow-publish",
    title: "Publish or schedule",
    description: "After approval, use Publish now or Schedule in the post panel. Delivery status appears there as the job runs.",
  },
  {
    screen: "overview",
    target: "workflow-simulation",
    fallback: "workflow-publish",
    title: "Test how recovery works",
    description: "In preview mode, enable Failure simulation before publishing. Use Turn off simulation & retry on the failed post to recover from the same panel."
  },
  {
    screen: "overview",
    target: "api-settings",
    title: "Fill API settings for real use",
    description: "Open API settings to add your Gemini API key for live generation and claim checks, or switch delivery to Live mode with your Facebook Page or Instagram account credentials."
  },
] as const;

type Step = typeof guideSteps[number];
type Rect = { left: number; top: number; width: number; height: number };
type Position = { panel: Rect; spotlight: Rect | null; arrow: number; above: boolean };
const edge = 12;
const bottomEdge = 76;
const gap = 14;
const fit = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function placePanel(target: DOMRect | undefined, height: number): Position {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(336, viewportWidth - edge * 2);
  if (!target) {
    return {
      panel: { left: (viewportWidth - width) / 2, top: Math.max(edge, (viewportHeight - height) / 2), width, height },
      spotlight: null, arrow: 0, above: false,
    };
  }

  const left = Math.max(edge / 2, target.left - 6);
  const top = Math.max(edge / 2, target.top - 6);
  const right = Math.min(viewportWidth - edge / 2, target.right + 6);
  const bottom = Math.min(viewportHeight - edge / 2, target.bottom + 6);
  const middle = (left + right) / 2;
  const above = viewportHeight - bottom < height + gap + edge && top > viewportHeight - bottom;
  const panelLeft = fit(middle - width / 2, edge, viewportWidth - width - edge);
  const panelTop = fit(above ? top - height - gap : bottom + gap, edge, viewportHeight - height - bottomEdge);
  return {
    panel: { left: panelLeft, top: panelTop, width, height },
    spotlight: { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) },
    arrow: fit(middle - panelLeft, 18, width - 18),
    above,
  };
}

function findTarget(step: Step) {
  const selector = (name: string) => document.querySelector<HTMLElement>('[data-guide-target="' + name + '"]');
  return selector(step.target) ?? ("fallback" in step ? selector(step.fallback) : null);
}

export function GuideTour({ index, goTo, onClose }: {
  index: number; goTo: (index: number) => void; onClose: () => void;
}) {
  const step = guideSteps[index];
  const [position, setPosition] = useState<Position>();
  const panelRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const reduced = useReducedMotion();
  const last = index === guideSteps.length - 1;

  useLayoutEffect(() => {
    let frame = 0;
    const panel = panelRef.current;
    if (!panel) return;
    const target = findTarget(step);
    const bounds = target?.getBoundingClientRect();
    if (bounds && (bounds.top < 76 || bounds.bottom > window.innerHeight - 96)) {
      target?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }

    function update() {
      const bounds = findTarget(step)?.getBoundingClientRect();
      const visible = bounds && bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
      setPosition(placePanel(visible ? bounds : undefined, panel?.offsetHeight ?? 180));
    }

    function schedule() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    }

    update();
    nextRef.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(panel);
    if (target) observer.observe(target);
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
      window.cancelAnimationFrame(frame);
    };
  }, [step]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
    if (event.key !== "Tab") return;
    const controls = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const first = controls[0];
    const final = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      final?.focus();
    } else if (!event.shiftKey && document.activeElement === final) {
      event.preventDefault();
      first?.focus();
    }
  }

  return <div className="guide-layer">
    {position?.spotlight
      ? <motion.div className="guide-cutout" aria-hidden="true" initial={false} animate={position.spotlight}
          transition={{ duration: reduced ? 0 : 0.2, ease: "easeOut" }} />
      : <div className="guide-scrim" aria-hidden="true" />}
    <section className="guide-panel" ref={panelRef} role="dialog" aria-modal="true"
      aria-labelledby="guide-title" aria-describedby="guide-description" onKeyDown={onKeyDown}
      style={position ? { left: position.panel.left, top: position.panel.top, width: position.panel.width } : undefined}>
      {position?.spotlight && <i aria-hidden="true" className={"guide-arrow " + (position.above ? "below" : "above")} style={{ left: position.arrow }} />}
      <div className="guide-heading">
        <p className="guide-progress" aria-label={"Step " + (index + 1) + " of " + guideSteps.length}>{index + 1} / {guideSteps.length}</p>
        <button className="icon-button" type="button" aria-label="Close guide" onClick={onClose}><X size={17} /></button>
      </div>
      <div className="guide-copy" key={index} aria-live="polite">
        <h2 id="guide-title">{step.title}</h2>
        <p id="guide-description">{step.description}</p>
      </div>
      <div className="guide-actions">
        {index > 0 && <button type="button" className="button small" onClick={() => goTo(index - 1)}><ArrowLeft size={14} />Back</button>}
        <button type="button" className="button small primary" ref={nextRef} onClick={() => last ? onClose() : goTo(index + 1)}>
          {last ? "Done" : "Next"}{last ? <Check size={14} /> : <ArrowRight size={14} />}
        </button>
      </div>
    </section>
  </div>;
}
