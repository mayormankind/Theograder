import { NextResponse } from 'next/server';

/**
 * GET /.well-known/mcp
 *
 * MCP (Model Context Protocol) server manifest.
 * Allows Claude, ChatGPT plug-ins, and other MCP-compatible agents to
 * discover TheoGrader's tool surface and connection details.
 *
 * Spec: https://spec.modelcontextprotocol.io/specification/
 */
export async function GET() {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'https://theograder.vercel.app';

  const manifest = {
    schema_version: '2025-03-26',
    name: 'TheoGrader',
    description:
      'AI-assisted grading for handwritten examination scripts at Nigerian universities. ' +
      'Create exams, upload scripts, define rubrics, trigger semantic grading, and review results.',
    homepage: base,
    contact_email: 'support@theograder.com',
    /** Streamable HTTP transport — agents POST to this URL */
    transport: {
      type: 'streamable-http',
      url: `${base}/api/mcp`,
    },
    /** Fallback SSE transport for backward-compat clients */
    sse: {
      url: `${base}/api/mcp/sse`,
    },
    /**
     * Declarative tool listing — lets agents understand capability surface
     * before making a connection.
     */
    tools: [
      {
        name: 'list_exams',
        description: 'List examination records for the authenticated lecturer, with optional status and keyword filters.',
        inputSchema: {
          type: 'object',
          properties: {
            page: { type: 'integer', default: 1 },
            limit: { type: 'integer', default: 10 },
            status: { type: 'string', enum: ['ALL', 'DRAFT', 'ACTIVE', 'GRADING', 'COMPLETED'] },
            search: { type: 'string' },
          },
        },
      },
      {
        name: 'create_exam',
        description: 'Create a new examination record.',
        inputSchema: {
          type: 'object',
          required: ['title', 'totalMarks'],
          properties: {
            title: { type: 'string' },
            courseCode: { type: 'string' },
            courseName: { type: 'string' },
            totalMarks: { type: 'number', minimum: 1 },
            examInstructions: { type: 'string' },
          },
        },
      },
      {
        name: 'list_rubrics',
        description: 'List marking rubrics for the authenticated lecturer.',
        inputSchema: {
          type: 'object',
          properties: {
            examId: { type: 'string' },
            templates: { type: 'boolean' },
          },
        },
      },
      {
        name: 'create_rubric',
        description: 'Create a marking rubric with questions and expected answer points.',
        inputSchema: {
          type: 'object',
          required: ['title', 'questions'],
          properties: {
            title: { type: 'string' },
            examId: { type: 'string' },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                required: ['question', 'maxScore'],
                properties: {
                  question: { type: 'string' },
                  maxScore: { type: 'number' },
                  points: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        point: { type: 'string' },
                        maxScore: { type: 'number' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      {
        name: 'list_results',
        description: 'List grading results for an exam, with optional score-range and status filters.',
        inputSchema: {
          type: 'object',
          properties: {
            examId: { type: 'string' },
            status: { type: 'string', enum: ['PENDING_REVIEW', 'APPROVED', 'OVERRIDDEN'] },
            scoreMin: { type: 'number' },
            scoreMax: { type: 'number' },
            page: { type: 'integer', default: 1 },
            limit: { type: 'integer', default: 10 },
          },
        },
      },
      {
        name: 'get_dashboard_stats',
        description: 'Get aggregate statistics: total exams, scripts uploaded, graded count, and pending review count.',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
    /** Machine-readable API references */
    references: {
      openapi: `${base}/openapi.json`,
      llms_txt: `${base}/llms.txt`,
      docs: `${base}/contact`,
    },
  };

  return NextResponse.json(manifest, {
    headers: {
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

/** Allow CORS preflight for agent clients */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
