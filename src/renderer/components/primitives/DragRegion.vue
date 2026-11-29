<!--
  The 40px header of a panel: a row that moves the window when it is dragged (DESIGN_SPEC 5). The
  buttons, fields and other controls inside stay clickable, the empty space between them stays a
  handle. Put anything in it: the wordmark, a title, IconButtons.

  A control that is not a native control and carries no ARIA widget role needs `data-no-drag`. The
  recording pill is not made of this component: Surface form="pill" is a drag region as a whole, and
  imports this file for the rules below.
-->
<template>
  <div class="kr-drag kr-drag-region">
    <slot />
  </div>
</template>

<style>
/*
 * The window drag handle (UI-04; DESIGN_SPEC 5 "Drag regions", docs/plan/04 section 2.2). Shared by
 * this component and by Surface.vue (the whole recording pill).
 *
 * `-webkit-app-region: drag` turns the box into a handle that moves the frameless window, and the
 * operating system takes its mouse events: nothing inside it can be clicked. So every interactive
 * element inside is `no-drag`. The rule names elements by what they are, wherever they sit in the
 * region (a button inside a child component included), and leaves everything else draggable: the
 * empty space of a header, a title, the timer, the meter. The empty space is where people grab a
 * window, so a rule that made every direct child `no-drag` would leave a dead strip in the middle.
 *
 * Plain CSS with a `kr-` class, not a scoped style: scoped styles do not reach the content that a
 * parent puts in the slot.
 */
.kr-drag {
  -webkit-app-region: drag;
}

.kr-drag
  :is(
    button,
    a[href],
    input,
    select,
    textarea,
    summary,
    label,
    [contenteditable]:not([contenteditable='false']),
    [tabindex]:not([tabindex='-1']),
    [role='button'],
    [role='checkbox'],
    [role='combobox'],
    [role='link'],
    [role='menuitem'],
    [role='menuitemcheckbox'],
    [role='menuitemradio'],
    [role='option'],
    [role='radio'],
    [role='slider'],
    [role='spinbutton'],
    [role='switch'],
    [role='tab'],
    [role='textbox'],
    [data-no-drag]
  ) {
  -webkit-app-region: no-drag;
}

/* `position: relative` lets a title be centred over the whole row with `position: absolute`. */
.kr-drag-region {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-4);
  block-size: var(--size-header-height);
}
</style>
