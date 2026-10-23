import { NextRequest, NextResponse } from 'next/server';

/**
 * Agent-friendly 404 handler for unknown /api/* paths.
 * Returns Markdown when Accept: text/markdown is present.
 */
export async function GET(request: NextRequest) {
  return notFoundResponse(request);
}
export async function POST(request: NextRequest) {
  return notFoundResponse(request);
}
export async function PUT(request: NextRequest) {
  return notFoundResponse(request);
}
export async function PATCH(request: NextRequest) {
  return notFoundResponse(request);
}
export async function DELETE(request: NextRequest) {
  return notFoundResponse(request);
}

function notFoundResponse(request: NextRequest) {
  const accept = request.headers.get('accept') ?? '';
  if (accept.includes('text/markdown')) {
    const body = `# 404 – Page Not Found

The resource you requested does not exist on TheoGrader.

## Help

- [Homepage](https://theograder.vercel.app/)
- [API documentation](https://theograder.vercel.app/api)
- [OpenAPI specification](https://theograder.vercel.app/openapi.json)
- [llms.txt](https://theograder.vercel.app/llms.txt)

If you believe this is an error, please contact support.
`;
    return new NextResponse(body, {
      status: 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Vary': 'Accept',
      },
    });
  }

  return NextResponse.json(
    {
      error: 'Not Found',
      message: 'The requested resource does not exist.',
      docs: 'https://theograder.vercel.app/api',
      openapi: 'https://theograder.vercel.app/openapi.json',
    },
    {
      status: 404,
      headers: { 'Vary': 'Accept' },
    }
  );
}
