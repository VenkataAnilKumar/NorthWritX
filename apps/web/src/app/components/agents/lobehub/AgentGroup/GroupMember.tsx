// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import { ChevronRightIcon, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';

import rows from '../ProfileEditor/rows.module.css';
import styles from './group.module.css';

export interface GroupMemberItem {
  description: string;
  /** Opens the member. The reader has no page of their own. */
  href?: string;
  icon: LucideIcon;
  id: string;
  tag: string;
  title: string;
}

interface GroupMemberProps {
  desc: string;
  members: GroupMemberItem[];
  title: string;
}

/** The members in the order they work. */
const GroupMember = ({ desc, members, title }: GroupMemberProps) => {
  const id = useId();

  return (
    <section aria-labelledby={id} className={rows.group}>
      <header className={rows.heading}>
        <h3 className="!mb-0" id={id}>
          {title}
        </h3>
        <p className="text-muted-foreground">{desc}</p>
      </header>
      <ol>
        {members.map(({ description, href, icon: Icon, id: key, tag, title: name }) => (
          <li className={rows.row} key={key}>
            <div className={rows.item}>
              <span aria-hidden className={rows.tile}>
                <Icon size={18} />
              </span>
              <div className={rows.text}>
                <p className="font-medium">
                  {href ? (
                    <Link className={styles.memberLink} href={href} scroll={false}>
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                </p>
                <p className="text-muted-foreground">{description}</p>
              </div>
              <span className={rows.tag}>{tag}</span>
              <ChevronRightIcon aria-hidden className={href ? undefined : 'invisible'} size={16} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
};

export default GroupMember;
