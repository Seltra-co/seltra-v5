import type * as React from 'react'
import { cn } from '@/lib/utils'

type ItemVariant = 'default' | 'outline' | 'muted'
type ItemSize = 'default' | 'sm' | 'xs'

function Item({ className, variant = 'default', size = 'default', ...props }: React.ComponentProps<'div'> & { variant?: ItemVariant; size?: ItemSize }) {
  return <div data-slot="item" data-variant={variant} data-size={size} className={cn('group/item flex w-full flex-wrap items-center rounded-xl border text-sm', variant === 'outline' ? 'border-white/10' : variant === 'muted' ? 'border-transparent bg-white/[0.04]' : 'border-transparent', size === 'xs' ? 'gap-2 px-2.5 py-2' : size === 'sm' ? 'gap-3 px-3.5 py-3' : 'gap-3.5 px-4 py-3.5', className)} {...props} />
}

function ItemMedia({ className, variant = 'default', ...props }: React.ComponentProps<'div'> & { variant?: 'default' | 'icon' | 'image' }) {
  return <div data-slot="item-media" data-variant={variant} className={cn('flex shrink-0 items-center justify-center gap-2', variant === 'icon' && '[&_svg:not([class*=size-])]:size-4', variant === 'image' && 'size-10 overflow-hidden rounded-lg [&_img]:size-full [&_img]:object-cover', className)} {...props} />
}

function ItemContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="item-content" className={cn('flex min-w-0 flex-1 flex-col gap-1', className)} {...props} />
}

function ItemTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="item-title" className={cn('flex min-w-0 items-center gap-2 text-sm font-medium leading-snug', className)} {...props} />
}

function ItemDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return <p data-slot="item-description" className={cn('text-left text-xs leading-5 text-white/55', className)} {...props} />
}

function ItemActions({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="item-actions" className={cn('flex shrink-0 items-center gap-2', className)} {...props} />
}

export { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions }
