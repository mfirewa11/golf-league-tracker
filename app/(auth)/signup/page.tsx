import SignupForm from './_components/signup-form'

interface Props {
  searchParams: Promise<{ redirect?: string }>
}

export default async function SignupPage({ searchParams }: Props) {
  const { redirect: redirectTo } = await searchParams
  return <SignupForm redirectTo={redirectTo} />
}
