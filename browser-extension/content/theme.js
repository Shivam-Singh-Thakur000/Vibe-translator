(function(root) {
  'use strict';
  root.VT.SHADOW_STYLES = String.raw`/* Hallmark · Monochrome Carbon & Chalk White Shadow DOM Theme */
:host,
.vt-root {
  --vt-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.vt-root,
.vt-root * {
  box-sizing: border-box;
  font-family: var(--vt-font);
}

.vt-root {
  pointer-events: auto;
}

@keyframes vt-enter {
  from {
    opacity: 0;
    transform: translateY(3px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes vt-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes vt-text-reveal {
  from {
    opacity: 0;
    filter: blur(5px);
    transform: translateY(2px);
  }
  to {
    opacity: 1;
    filter: blur(0);
    transform: translateY(0);
  }
}

/* Single sleek matte carbon glass pill containing two single-layer tactile buttons */
.vt-selection-dock {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(9, 9, 11, 0.94);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.11),
    0 10px 26px rgba(0, 0, 0, 0.55);
  font-family: var(--vt-font);
  user-select: none;
  animation: vt-enter 120ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
  transition:
    opacity 110ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-selection-dock.vt-is-exiting,
.vt-tooltip.vt-is-exiting {
  animation: none;
  opacity: 0;
  transform: translateY(2px) scale(0.98);
  pointer-events: none;
}

.vt-selection-dock.vt-is-busy {
  pointer-events: none;
}

.vt-selection-btn {
  all: initial;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 28px;
  border-radius: 999px;
  font-family: var(--vt-font);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  user-select: none;
  transition:
    background-color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
}

.vt-selection-btn:active {
  transform: scale(0.95);
}

.vt-selection-btn:focus-visible {
  outline: 2px solid #F4F4F5;
  outline-offset: 1px;
}

.vt-btn-face {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  border: 0;
  background: transparent;
  overflow: hidden;
  pointer-events: none;
  transform: perspective(180px) rotateX(var(--vt-tilt-x, 0deg)) rotateY(var(--vt-tilt-y, 0deg));
  transition: transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-btn-sheen {
  position: absolute;
  inset: 0;
  opacity: var(--vt-sheen, 0);
  background: radial-gradient(
    34px circle at var(--vt-px, 50%) var(--vt-py, 50%),
    rgba(255, 255, 255, 0.2),
    transparent 72%
  );
  transition: opacity 150ms ease;
  pointer-events: none;
}

/* V down: clean dark matte glass */
.vt-btn-read {
  background: #18181B;
  color: #F4F4F5;
  border: 0;
}

.vt-btn-read:hover {
  background: #27272A;
}

/* V up-right: primary Chalk White fill with dark carbon ink */
.vt-btn-replace {
  background: #F4F4F5;
  color: #09090B;
  border: 0;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55);
}

.vt-btn-replace:hover {
  background: #FFFFFF;
}

.vt-btn-replace .vt-btn-sheen {
  background: radial-gradient(
    34px circle at var(--vt-px, 50%) var(--vt-py, 50%),
    rgba(9, 9, 11, 0.14),
    transparent 72%
  );
}

.vt-btn-hairline-svg {
  position: relative;
  width: 24px;
  height: 18px;
  display: block;
}

.vt-hl-glyph {
  stroke: currentColor;
}

.vt-hl-vector {
  stroke: #A1A1AA;
  transition: stroke 140ms ease;
}

.vt-btn-read:hover .vt-hl-vector {
  stroke: #F4F4F5;
}

.vt-btn-replace .vt-hl-vector {
  stroke: #09090B;
}

.vt-spinner {
  position: relative;
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.75px solid rgba(244, 244, 245, 0.25);
  border-top-color: #F4F4F5;
  animation: vt-spin 650ms linear infinite;
  flex-shrink: 0;
}

.vt-btn-replace .vt-spinner {
  border-color: rgba(9, 9, 11, 0.22);
  border-top-color: #09090B;
}

.vt-selection-btn.vt-is-loading .vt-btn-hairline-svg {
  display: none;
}

.vt-selection-btn[data-hint]:hover::after,
.vt-selection-btn[data-hint]:focus-visible::after {
  content: attr(data-hint);
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 8px;
  border-radius: 7px;
  background: #111113;
  color: #F4F4F5;
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 6px 16px rgba(0, 0, 0, 0.52);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  pointer-events: none;
}

.vt-selection-dock.vt-hint-below .vt-selection-btn[data-hint]:hover::after,
.vt-selection-dock.vt-hint-below .vt-selection-btn[data-hint]:focus-visible::after {
  bottom: auto;
  top: calc(100% + 8px);
}

.vt-selection-dock.vt-hint-left .vt-selection-btn[data-hint]:hover::after,
.vt-selection-dock.vt-hint-left .vt-selection-btn[data-hint]:focus-visible::after {
  left: 0;
  transform: none;
}

.vt-selection-dock.vt-hint-right .vt-selection-btn[data-hint]:hover::after,
.vt-selection-dock.vt-hint-right .vt-selection-btn[data-hint]:focus-visible::after {
  left: auto;
  right: 0;
  transform: none;
}

.vt-tooltip {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: max-content;
  min-width: 220px;
  max-width: 368px;
  padding: 12px 14px;
  border-radius: 12px;
  background: rgba(17, 17, 19, 0.96);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #F4F4F5;
  border: 1px solid rgba(255, 255, 255, 0.09);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.11),
    0 18px 40px rgba(0, 0, 0, 0.58);
  font-family: var(--vt-font);
  font-size: 13px;
  line-height: 1.48;
  box-sizing: border-box;
  animation: vt-enter 120ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
  transition:
    opacity 110ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-tooltip.vt-is-resized {
  max-width: none;
}

.vt-tooltip.vt-is-dragging,
.vt-tooltip.vt-is-resizing {
  animation: none;
  transition: opacity 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
  user-select: none;
  border-color: rgba(255, 255, 255, 0.16);
}

.vt-tooltip.vt-is-cloth-active {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.vt-tooltip.vt-is-cloth-active .vt-tooltip-header {
  position: relative;
  z-index: 2;
  margin: -13px -15px 0;
  padding: 13px 15px 9px;
  border-radius: 12px 12px 0 0;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  background: rgba(17, 17, 19, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-bottom-color: rgba(255, 255, 255, 0.08);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.11);
}

.vt-tooltip.vt-is-cloth-active .vt-tooltip-body,
.vt-tooltip.vt-is-cloth-active .vt-vibe-row,
.vt-tooltip.vt-is-cloth-active .vt-card-footer,
.vt-tooltip.vt-is-cloth-active .vt-resize-handle,
.vt-tooltip.vt-is-cloth-active .vt-resize-edge-r,
.vt-tooltip.vt-is-cloth-active .vt-resize-edge-b {
  visibility: hidden;
}

.vt-cloth-overlay {
  all: initial;
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 2147483646;
  pointer-events: none;
  display: block;
  will-change: opacity;
}

.vt-tooltip-header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 0 9px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12px;
  color: #A1A1AA;
  cursor: grab;
  user-select: none;
  flex-shrink: 0;
}

.vt-tooltip.vt-is-dragging .vt-tooltip-header {
  cursor: grabbing;
}

.vt-tooltip-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}

.vt-drag-grip {
  width: 10px;
  height: 12px;
  color: rgba(161, 161, 170, 0.65);
  flex-shrink: 0;
  transition: color 120ms ease;
}

.vt-tooltip-header:hover .vt-drag-grip {
  color: #F4F4F5;
}

.vt-tooltip-title {
  font-size: 11.5px;
  font-weight: 500;
  color: #F4F4F5;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.vt-card-footer {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding-top: 7px;
  margin-top: 2px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  flex-shrink: 0;
}

.vt-lang-pair {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: 0.01em;
  color: rgba(161, 161, 170, 0.84);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.vt-info-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.vt-info-btn {
  all: unset;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 999px;
  background: #18181B;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #A1A1AA;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    border-color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
}

.vt-info-btn:hover,
.vt-info-btn[aria-expanded="true"] {
  background: #27272A;
  border-color: rgba(255, 255, 255, 0.28);
  color: #F4F4F5;
}

.vt-info-btn:active {
  transform: scale(0.94);
}

.vt-info-btn:focus-visible {
  outline: 2px solid #F4F4F5;
  outline-offset: 1px;
}

.vt-info-icon {
  width: 11px;
  height: 11px;
  pointer-events: none;
}

.vt-info-popover {
  position: absolute;
  top: calc(100% + 7px);
  left: -6px;
  z-index: 6;
  width: max-content;
  max-width: 240px;
  padding: 6px 9px;
  border-radius: 8px;
  background: #18181B;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.09),
    0 10px 24px rgba(0, 0, 0, 0.62);
  color: #F4F4F5;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  white-space: normal;
  word-break: break-word;
  pointer-events: auto;
  cursor: default;
  user-select: text;
}

.vt-info-popover[hidden] {
  display: none;
}

.vt-tooltip-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.vt-icon-action {
  all: unset;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: #A1A1AA;
  background: #18181B;
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
  cursor: pointer;
  transition:
    background-color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    border-color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    color 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
}

.vt-icon-close {
  width: 22px;
  padding: 0;
}

.vt-icon-action:hover {
  background: #27272A;
  border-color: rgba(255, 255, 255, 0.18);
  color: #F4F4F5;
}

.vt-icon-action:active {
  transform: scale(0.95);
}

.vt-icon-action:focus-visible {
  outline: 2px solid #F4F4F5;
  outline-offset: 1px;
}

.vt-icon-action.vt-is-copied {
  color: #4ADE80;
  background: rgba(34, 197, 94, 0.12);
  border-color: rgba(34, 197, 94, 0.32);
}

.vt-tooltip-body {
  position: relative;
  width: 100%;
  color: #F4F4F5;
  font-size: 13.5px;
  line-height: 1.52;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-width: thin;
  scrollbar-color: rgba(244, 244, 245, 0.28) rgba(9, 9, 11, 0.4);
}

.vt-tooltip-body.vt-is-revealing {
  animation: vt-text-reveal 160ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.vt-tooltip.vt-is-resized .vt-tooltip-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}

.vt-tooltip-body::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}

.vt-tooltip-body::-webkit-scrollbar-track {
  background: rgba(9, 9, 11, 0.4);
}

.vt-tooltip-body::-webkit-scrollbar-thumb {
  background: rgba(244, 244, 245, 0.28);
  border-radius: 999px;
}

.vt-tooltip-body::-webkit-scrollbar-thumb:hover {
  background: rgba(244, 244, 245, 0.46);
}

.vt-tooltip-body.vt-loading {
  display: flex;
  align-items: stretch;
  padding-right: 0;
  overflow: hidden;
  color: #A1A1AA;
}

/* 100% borderless magnetic-sand particle wave stage with soft alpha feathering */
.vt-wave-stage {
  position: relative;
  display: block;
  max-width: 100%;
  border: 0;
  outline: 0;
  box-shadow: none;
  background: transparent;
  overflow: hidden;
  opacity: 1;
  mask-image:
    linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%),
    linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%);
  mask-composite: intersect;
  -webkit-mask-image:
    linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%);
  transition: opacity 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-wave-fadeout {
  position: absolute;
  left: 14px;
  right: 14px;
  pointer-events: none;
  border: 0;
  outline: 0;
  box-shadow: none;
  overflow: hidden;
  background: radial-gradient(ellipse at 50% 50%, rgba(228, 228, 231, 0.12), transparent 72%);
  mask-image: linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%);
  opacity: 1;
  transition: opacity 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-wave-stage.vt-is-exiting,
.vt-wave-fadeout.vt-is-exiting,
.vt-draft-wave-overlay.vt-is-exiting {
  opacity: 0;
}

.vt-wave-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.vt-draft-wave-overlay {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  border: 0;
  outline: 0;
  box-shadow: none;
  overflow: hidden;
  background: transparent;
  opacity: 1;
  mask-image: linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 10%, #000 90%, transparent 100%);
  transition: opacity 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-tooltip-body.vt-error {
  color: #FB923C;
}

.vt-vibe-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0 3px 9px;
  border-left: 2px solid rgba(244, 244, 245, 0.35);
  font-size: 12px;
  color: #A1A1AA;
  flex-shrink: 0;
}

.vt-tone-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: #18181B;
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #E4E4E7;
  font-size: 10.5px;
  font-weight: 600;
  flex-shrink: 0;
}

.vt-tone-badge.vt-tone-friendly {
  background: rgba(34, 197, 94, 0.12);
  border-color: rgba(74, 222, 128, 0.3);
  color: #86EFAC;
}

.vt-tone-badge.vt-tone-urgent {
  background: rgba(234, 88, 12, 0.16);
  border-color: rgba(251, 146, 60, 0.36);
  color: #FDBA74;
}

.vt-tone-badge.vt-tone-sarcastic {
  background: #1E1E22;
  border-color: rgba(244, 244, 245, 0.22);
  color: #E4E4E7;
}

.vt-tone-badge.vt-tone-formal {
  background: rgba(148, 163, 184, 0.14);
  border-color: rgba(148, 163, 184, 0.28);
  color: #CBD5E1;
}

.vt-tone-badge.vt-tone-neutral {
  background: #18181B;
  border-color: rgba(255, 255, 255, 0.12);
  color: #D4D4D8;
}

.vt-toast {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  padding: 7px 11px;
  border: 1px solid rgba(34, 197, 94, 0.3);
  border-radius: 9px;
  background: rgba(9, 9, 11, 0.95);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.11),
    0 8px 22px rgba(0, 0, 0, 0.52);
  color: #4ADE80;
  font-family: var(--vt-font);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  pointer-events: none;
  animation: vt-enter 120ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
}

.vt-resize-handle {
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 14px;
  height: 14px;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  color: rgba(161, 161, 170, 0.58);
  cursor: nwse-resize;
  user-select: none;
  transition: color 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vt-resize-handle:hover,
.vt-tooltip.vt-is-resizing .vt-resize-handle {
  color: #F4F4F5;
}

.vt-resize-icon {
  width: 10px;
  height: 10px;
  pointer-events: none;
}

.vt-resize-edge-r {
  position: absolute;
  top: 10px;
  right: 0;
  bottom: 16px;
  width: 6px;
  cursor: ew-resize;
}

.vt-resize-edge-b {
  position: absolute;
  left: 10px;
  right: 16px;
  bottom: 0;
  height: 6px;
  cursor: ns-resize;
}

@media (prefers-reduced-motion: reduce) {
  .vt-selection-dock,
  .vt-tooltip,
  .vt-selection-btn,
  .vt-btn-face,
  .vt-btn-sheen,
  .vt-icon-action,
  .vt-info-btn,
  .vt-toast,
  .vt-wave-stage,
  .vt-wave-fadeout,
  .vt-draft-wave-overlay,
  .vt-tooltip-body.vt-is-revealing,
  .vt-resize-handle {
    animation-duration: 1ms;
    transition-duration: 1ms;
  }

  .vt-btn-face {
    transform: none;
  }

  @keyframes vt-text-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
}
`;
})(globalThis);
