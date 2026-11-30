<!--
  Icon (UI-12): an inline SVG of the Lucide set (DESIGN_SPEC 3.1 and 3.9, the design system's Icon).
  The icons that the app uses are vendored in icons.ts (the licence is licenses/lucide/LICENSE), so
  nothing is fetched and there is no dependency.

  <Icon name="search" />
  <Icon name="circle-check" :size="20" label="Ready" />

  name    one of the icons of icons.ts (`IconName`). An unknown name draws an empty <svg>
  size    pixels, 16 by default (DESIGN_SPEC: "Render at 16px"). A CSS length such as "1em" works too
  label   what the icon says, when it says something by itself. Without it the icon is decoration:
          aria-hidden, which is right next to a text label or inside a button that has its own name.
          With it the svg is role="img" with that aria-label

  The drawing: 24x24 viewBox, a 1.75 stroke, round caps and joins, no fill, and the stroke is
  `currentColor`, so the color is the one of the text around it (text-secondary by default, the tone
  color in a toast, `focus` for links). Everything that sets this is a presentation attribute, which
  the CSP allows, and the size is the width and height attributes: there is no style attribute.
  Other attributes (class, data-*) fall through to the <svg>.

  A button with an icon and no text names itself: <IconButton label="Close"><Icon name="x" /></IconButton>,
  or a Keycap with an aria-label. An icon that sits beside a visible label is not named at all.
-->
<script setup lang="ts">
import { computed } from 'vue'
import { ICONS, type IconDefinition, type IconName } from './icons.ts'

const props = withDefaults(
  defineProps<{
    name: IconName
    size?: number | string
    label?: string
  }>(),
  { size: 16, label: undefined },
)

// The registry is typed by its keys, so a name that is not one of them cannot be written down; a
// value that arrives some other way (a settings file, a prop of a loose caller) draws nothing.
const nodes = computed(
  () => (ICONS as Readonly<Record<string, IconDefinition>>)[props.name]?.nodes ?? [],
)
const named = computed(() => props.label !== undefined && props.label !== '')
</script>

<template>
  <svg
    class="kr-icon"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="named ? 'img' : undefined"
    :aria-label="named ? label : undefined"
    :aria-hidden="named ? undefined : 'true'"
  >
    <component
      :is="tag"
      v-for="([tag, attributes], index) in nodes"
      :key="index"
      v-bind="attributes"
    />
  </svg>
</template>

<style>
.kr-icon {
  flex: none;
}
</style>
