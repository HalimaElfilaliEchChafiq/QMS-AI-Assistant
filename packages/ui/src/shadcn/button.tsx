import * as React from 'react';

import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '../lib/utils';

// A disabled button is neutral and unmistakable: filled, secondary and outline variants
// lose their fill and take a dashed border, so they read neither as a primary
// nor as a secondary (grey) button; every variant takes muted text. The reason
// it is disabled goes in its title or in the text next to it.
const buttonVariants = cva(
  'focus-visible:ring-ring disabled:text-muted-foreground/70 inline-flex items-center justify-center rounded-md text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-1 focus-visible:outline-hidden disabled:pointer-events-none disabled:shadow-none',
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90 disabled:border-border shadow-xs disabled:border disabled:border-dashed disabled:bg-transparent',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:border-border shadow-xs disabled:border disabled:border-dashed disabled:bg-transparent',
        outline:
          'border-input bg-background hover:bg-accent hover:text-accent-foreground disabled:border-border border shadow-xs disabled:border-dashed disabled:bg-transparent',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80 disabled:border-border shadow-xs disabled:border disabled:border-dashed disabled:bg-transparent',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'decoration-primary underline-offset-4 hover:underline',
      },
      size: {
        // One control height across the product (docs/DESIGN.md): default and sm are the same.
        default: 'h-8 px-3',
        sm: 'h-8 px-3',
        lg: 'h-10 rounded-md px-6',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ComponentPropsWithRef<'button'>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button: React.FC<ButtonProps> = ({
  className,
  variant,
  size,
  asChild = false,
  ...props
}) => {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
};

Button.displayName = 'Button';

export { Button, buttonVariants };
