export default [
  {
    files: ['app/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@radix-ui/react-icons',
              message:
                'Use lucide-react: the product uses one icon set (docs/DESIGN.md).',
            },
            {
              name: '@kit/supabase/database',
              importNames: ['Database'],
              message:
                'Please use the application types from your app "~/lib/database.types" instead',
            },
          ],
        },
      ],
    },
  },
];
