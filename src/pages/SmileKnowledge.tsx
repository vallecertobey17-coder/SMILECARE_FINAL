import { KnowledgeBase } from '../components/KnowledgeBase'
import { PageHead } from '../components/ui'

/** Ask SMILE's knowledge base: the questions and answers it uses to reply to residents (admin only). */
export default function SmileKnowledge() {
  return (
    <div className="page">
      <PageHead
        title="Ask SMILE Knowledge"
        subtitle="The questions and answers Ask SMILE uses to reply to residents. Keep them short, correct and up to date."
      />
      <KnowledgeBase />
    </div>
  )
}
