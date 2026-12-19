import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { generateDtsBundle } from 'dts-bundle-generator'

const packageRoot = process.cwd()
const packageJson = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8'))
const entries = packageJson.geastackBuild?.entries
const mode = process.argv[2] ?? 'all'

if (!['all', 'js', 'types'].includes(mode)) {
  throw new Error(`Unknown build mode "${mode}". Use "all", "js", or "types".`)
}

if (!entries || typeof entries !== 'object' || Array.isArray(entries) || Object.keys(entries).length === 0) {
  throw new Error(`${packageJson.name} must define non-empty geastackBuild.entries in package.json.`)
}

const buildEntries = []
const outputStems = new Set()

for (const [subpath, source] of Object.entries(entries)) {
  if (subpath !== '.' && (!subpath.startsWith('./') || subpath.endsWith('/'))) {
    throw new Error(`Invalid package subpath "${subpath}" in geastackBuild.entries.`)
  }

  const subpathSegments = subpath === '.' ? [] : subpath.slice(2).split('/')
  if (subpathSegments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`Invalid package subpath "${subpath}" in geastackBuild.entries.`)
  }

  if (typeof source !== 'string') {
    throw new Error(`Entry "${subpath}" must point to a TypeScript file under src/.`)
  }

  const sourcePath = resolve(packageRoot, source)
  const sourceRelativePath = relative(packageRoot, sourcePath)
  if (
    isAbsolute(source) ||
    sourceRelativePath.startsWith('..') ||
    !sourceRelativePath.startsWith('src/') ||
    !sourceRelativePath.endsWith('.ts')
  ) {
    throw new Error(`Entry "${subpath}" must point to a TypeScript file under src/.`)
  }

  // Subpath exports use a directory entry so their runtime and type outputs stay together.
  const outputStem = subpath === '.' ? 'index' : `${subpathSegments.join('/')}/index`
  if (outputStems.has(outputStem)) {
    throw new Error(`Multiple package entrypoints map to dist/${outputStem}.`)
  }
  outputStems.add(outputStem)

  const expectedExports = {
    types: `./dist/${outputStem}.d.ts`,
    import: `./dist/${outputStem}.js`,
    require: `./dist/${outputStem}.cjs`,
  }
  const packageExport = packageJson.exports?.[subpath]
  for (const [condition, target] of Object.entries(expectedExports)) {
    if (packageExport?.[condition] !== target) {
      throw new Error(
        `Export "${subpath}" must map "${condition}" to "${target}" in package.json.`,
      )
    }
  }

  try {
    await access(sourcePath)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    throw new Error(`Source file for package entry "${subpath}" does not exist: ${sourceRelativePath}.`)
  }

  buildEntries.push({ subpath, sourcePath, outputStem })
}

if (mode === 'all' || mode === 'js') {
  await Promise.all(
    buildEntries.flatMap(({ sourcePath, outputStem }) =>
      [
        { format: 'cjs', extension: 'cjs' },
        { format: 'esm', extension: 'js' },
      ].map(({ format, extension }) =>
        build({
          entryPoints: [sourcePath],
          bundle: true,
          packages: 'external',
          minify: true,
          format,
          outfile: resolve(packageRoot, 'dist', `${outputStem}.${extension}`),
        }),
      ),
    ),
  )
}

if (mode === 'all' || mode === 'types') {
  const declarationFiles = generateDtsBundle(
    buildEntries.map(({ sourcePath }) => ({ filePath: sourcePath })),
    { preferredConfigPath: resolve(packageRoot, 'tsconfig.json') },
  )

  await Promise.all(
    buildEntries.map(async ({ outputStem }, index) => {
      const outputPath = resolve(packageRoot, 'dist', `${outputStem}.d.ts`)
      await mkdir(dirname(outputPath), { recursive: true })
      await writeFile(outputPath, declarationFiles[index])
    }),
  )
}
